import FirebaseAuth
import FirebaseCore
import FirebaseFirestore
import FirebaseFunctions
import Foundation

/// One entry of the conversation the chat API keeps (`api/chat.ts`, Gemini's message shape).
struct AIChatMessage: Codable, Equatable, Identifiable {
  struct Part: Codable, Equatable {
    let text: String
  }

  let id: UUID
  let role: String
  let parts: [Part]
  /// Present on an assistant reply when `/api/chat` created a group (`action.type == "createGroup"`).
  let groupID: String?

  var isUser: Bool { role == "user" }
  var text: String { parts.map(\.text).joined(separator: "\n") }

  init(role: String, parts: [Part], groupID: String? = nil) {
    self.id = UUID()
    self.role = role
    self.parts = parts
    self.groupID = groupID
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    self.id = UUID()
    self.role = try container.decode(String.self, forKey: .role)
    self.parts = try container.decode([Part].self, forKey: .parts)
    self.groupID = nil
  }

  func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(role, forKey: .role)
    try container.encode(parts, forKey: .parts)
  }

  enum CodingKeys: String, CodingKey {
    case role
    case parts
  }

  static func == (lhs: AIChatMessage, rhs: AIChatMessage) -> Bool {
    lhs.role == rhs.role && lhs.parts == rhs.parts && lhs.groupID == rhs.groupID
  }
}

struct ArenaPersona: Identifiable, Hashable {
  let id: String
  let name: String
  let description: String
}

struct ArenaTurn: Identifiable, Hashable {
  let id: String
  let index: Int
  let speaker: String
  let text: String
}

struct ArenaDebateResult {
  let debateID: String
  let summary: String
  let winner: String
  let verdictReason: String
  let remaining: Int?
  let turns: [ArenaTurn]
}

struct ArenaUsage {
  let used: Int
  let limit: Int
  let remaining: Int
}

protocol AIRepo {
  func sendChatMessage(
    _ message: String, history: [AIChatMessage], onDelta: @MainActor (String) -> Void
  ) async throws -> AIChatMessage
  func fetchArenaPersonas() async throws -> [ArenaPersona]
  func fetchArenaUsage() async throws -> ArenaUsage
  func createDebate(topic: String, personaA: String, personaB: String) async throws -> ArenaDebateResult
  /// Turns of a debate, for saved debates shown on the profile.
  func fetchDebateTurns(debateID: String) async throws -> [ArenaTurn]
}

enum AIRepoError: LocalizedError {
  case firebaseNotConfigured
  case userNotAuthenticated
  case server(String)
  case invalidResponse

  var errorDescription: String? {
    switch self {
    case .firebaseNotConfigured:
      return "Firebase no está configurado."
    case .userNotAuthenticated:
      return "Debes iniciar sesión."
    case .server(let message):
      return message
    case .invalidResponse:
      return "La IA devolvió una respuesta inválida. Intenta de nuevo."
    }
  }
}

final class FirebaseAIRepo: AIRepo {
  /// Limits enforced by `validateChatRequest` in api/chat.ts.
  static let maxMessageLength = Limits.AIChat.messageMaxLength
  private static let maxHistoryMessages = Limits.AIChat.historyMaxMessages
  private static let maxHistoryCharacters = Limits.AIChat.historyMaxTotalLength
  /// Same region as the Arena callables (functions/src/arena/createDebate.ts).
  private static let functionsRegion = "us-central1"
  /// A debate generates six turns plus a verdict, well past the SDK's 70-second default.
  private static let createDebateTimeout: TimeInterval = 300

  private let session: URLSession

  init(session: URLSession = .shared) {
    self.session = session
  }

  func sendChatMessage(
    _ message: String, history: [AIChatMessage], onDelta: @MainActor (String) -> Void
  ) async throws -> AIChatMessage {
    guard FirebaseApp.app() != nil else { throw AIRepoError.firebaseNotConfigured }
    guard let user = Auth.auth().currentUser else { throw AIRepoError.userNotAuthenticated }
    let token = try await user.getIDToken()

    var request = URLRequest(url: LegalConfig.apiBaseURL.appendingPathComponent("api/chat"))
    request.httpMethod = "POST"
    request.timeoutInterval = 100
    request.setValue("application/x-ndjson", forHTTPHeaderField: "Accept")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.httpBody = try JSONEncoder().encode(
      ChatRequestBody(message: message, history: Self.trimmedHistory(history))
    )

    let (bytes, response) = try await session.bytes(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    return try await Self.decodeChatStream(bytes.lines, status: status, onDelta: onDelta)
  }

  /// Only a complete terminal response belongs in history.
  static func decodeChatStream<Lines: AsyncSequence>(
    _ lines: Lines, status: Int, onDelta: @MainActor (String) -> Void
  ) async throws -> AIChatMessage where Lines.Element == String {
    for try await line in lines {
      try Task.checkCancellation()
      guard !line.isEmpty else { continue }
      let data = Data(line.utf8)
      if status == 200, let part = try? JSONDecoder().decode(ChatDelta.self, from: data) {
        await onDelta(part.delta)
      } else {
        return try decodeChatResponse(from: data, status: status)
      }
    }
    throw AIRepoError.server("Se interrumpió la respuesta. Intenta de nuevo.")
  }

  func fetchArenaPersonas() async throws -> [ArenaPersona] {
    let data = try await call("getArenaPersonas")
    guard let list = data as? [[String: Any]] else { throw AIRepoError.invalidResponse }
    return list.compactMap { item in
      guard let id = item["id"] as? String, let name = item["name"] as? String else { return nil }
      return ArenaPersona(id: id, name: name, description: item["description"] as? String ?? "")
    }
  }

  func fetchArenaUsage() async throws -> ArenaUsage {
    guard let data = try await call("getArenaUsage") as? [String: Any] else {
      throw AIRepoError.invalidResponse
    }
    return ArenaUsage(
      used: FirestoreValue.int(data["used"]) ?? 0,
      limit: FirestoreValue.int(data["limit"]) ?? 0,
      remaining: FirestoreValue.int(data["remaining"]) ?? 0
    )
  }

  func createDebate(topic: String, personaA: String, personaB: String) async throws -> ArenaDebateResult {
    let clientDebateID = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    let payload: [String: Any] = [
      "topic": topic,
      "personaA": personaA,
      "personaB": personaB,
      // Debates made in the app stay private: they are only shown to their author here.
      "visibility": "private",
      "clientDebateId": clientDebateID,
    ]
    guard let user = Auth.auth().currentUser else { throw AIRepoError.userNotAuthenticated }
    let token = try await user.getIDToken()
    var request = URLRequest(url: LegalConfig.apiBaseURL.appendingPathComponent("api/arena"))
    request.httpMethod = "POST"
    request.timeoutInterval = Self.createDebateTimeout
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.httpBody = try JSONSerialization.data(withJSONObject: payload)
    let (body, response) = try await session.data(for: request)
    let data = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
    guard (response as? HTTPURLResponse)?.statusCode == 200,
          let debateID = data["debateId"] as? String, !debateID.isEmpty else {
      throw AIRepoError.server(data["error"] as? String ?? "No se pudo generar el debate. Intenta de nuevo.")
    }

    let verdict = data["verdict"] as? [String: Any]
    return ArenaDebateResult(
      debateID: debateID,
      summary: data["summary"] as? String ?? "",
      winner: verdict?["winner"] as? String ?? "draw",
      verdictReason: verdict?["reason"] as? String ?? "",
      remaining: FirestoreValue.int(data["remaining"]),
      turns: (try? await fetchTurns(debateID: debateID)) ?? []
    )
  }

  func fetchDebateTurns(debateID: String) async throws -> [ArenaTurn] {
    guard FirebaseApp.app() != nil else { throw AIRepoError.firebaseNotConfigured }
    return try await fetchTurns(debateID: debateID)
  }

  private func fetchTurns(debateID: String) async throws -> [ArenaTurn] {
    let snapshot = try await Firestore.firestore()
      .collection(FirestoreCollections.arenaDebates).document(debateID)
      .collection(FirestoreSubcollections.turns)
      .order(by: "idx")
      .getDocuments()
    return snapshot.documents.compactMap { doc in
      let data = doc.data()
      guard let text = data["text"] as? String else { return nil }
      return ArenaTurn(
        id: doc.documentID,
        index: FirestoreValue.int(data["idx"]) ?? 0,
        speaker: data["speaker"] as? String ?? "A",
        text: text
      )
    }
  }

  private func call(_ name: String, payload: Any? = nil, timeout: TimeInterval? = nil) async throws -> Any {
    guard FirebaseApp.app() != nil else { throw AIRepoError.firebaseNotConfigured }
    guard Auth.auth().currentUser != nil else { throw AIRepoError.userNotAuthenticated }

    let callable = Functions.functions(region: Self.functionsRegion).httpsCallable(name)
    if let timeout {
      callable.timeoutInterval = timeout
    }
    do {
      return try await callable.call(payload).data
    } catch {
      // The callables send user-facing Spanish messages (HttpsError); keep them.
      let message = (error as NSError).localizedDescription
      throw AIRepoError.server(message.isEmpty ? "No se pudo contactar a la IA." : message)
    }
  }

  /// Decodes `/api/chat` responses and attaches optional group creation actions to the assistant reply.
  static func decodeChatResponse(from data: Data, status: Int) throws -> AIChatMessage {
    let payload = try? JSONDecoder().decode(ChatResponseBody.self, from: data)
    let actionGroupID: String? = {
      guard payload?.action?.type == "createGroup",
            let rawID = payload?.action?.groupId?.trimmingCharacters(in: .whitespacesAndNewlines),
            !rawID.isEmpty
      else {
        return nil
      }
      return rawID
    }()

    if let text = payload?.response, !text.isEmpty {
      return AIChatMessage(role: "model", parts: [.init(text: text)], groupID: actionGroupID)
    }
    // Older servers can return only history.
    if (200..<300).contains(status), let last = payload?.history?.last, !last.isUser {
      return AIChatMessage(role: last.role, parts: last.parts, groupID: actionGroupID)
    }
    throw AIRepoError.server(Self.chatErrorMessage(status: status, serverMessage: payload?.error))
  }

  /// Keeps the newest messages within the API's count, per-part, and total size limits.
  static func trimmedHistory(_ history: [AIChatMessage]) -> [AIChatMessage] {
    let normalized: [AIChatMessage] = history.compactMap { entry in
      guard entry.role == "user" || entry.role == "model" else { return nil }
      let parts: [AIChatMessage.Part] = entry.parts.compactMap { part in
        let trimmed = part.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        // JavaScript measures the API limit in UTF-16 units. Keep whole Unicode scalars.
        let units = trimmed.utf16.prefix(maxMessageLength)
        let splitsPair = units.last.map { (0xD800...0xDBFF).contains($0) } ?? false
        return AIChatMessage.Part(text: String(decoding: units.dropLast(splitsPair ? 1 : 0), as: UTF16.self))
      }
      guard !parts.isEmpty else { return nil }
      return AIChatMessage(role: entry.role, parts: parts, groupID: entry.groupID)
    }

    var trimmed = Array(normalized.suffix(maxHistoryMessages))
    while !trimmed.isEmpty,
      trimmed.reduce(0, { total, message in
        total + message.parts.reduce(0) { $0 + $1.text.utf16.count }
      }) > maxHistoryCharacters
    {
      trimmed.removeFirst()
    }
    // Gemini expects the conversation to start with a user turn.
    while let first = trimmed.first, !first.isUser {
      trimmed.removeFirst()
    }
    return trimmed
  }

  private static func chatErrorMessage(status: Int, serverMessage: String?) -> String {
    switch status {
    case 401:
      return "Tu sesión expiró. Vuelve a iniciar sesión."
    case 403:
      return serverMessage ?? "Debes aceptar el consentimiento de IA."
    case 429:
      return "Llegaste al límite de mensajes por ahora. Intenta más tarde."
    case 504:
      return "La IA tardó demasiado en responder. Intenta de nuevo."
    default:
      return "No se pudo contactar a la IA. Intenta de nuevo."
    }
  }
}

private struct ChatDelta: Decodable {
  let delta: String
}

private struct ChatRequestBody: Encodable {
  let useOpenAI = true
  let message: String
  let history: [AIChatMessage]
}

private struct ChatActionBody: Decodable {
  let type: String?
  let groupId: String?
}

private struct ChatResponseBody: Decodable {
  let response: String?
  let history: [AIChatMessage]?
  let error: String?
  let action: ChatActionBody?
}
