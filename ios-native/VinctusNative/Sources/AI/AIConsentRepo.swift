import FirebaseCore
import FirebaseFirestore
import Foundation

enum AIConsentSource: String {
  case settings
  case aiChat = "ai_chat"
  case arena
  case migration

  // The previous disclosure did not include OpenAI on iPhone.
  var consentKey: String { "v2:" + rawValue }
  static func current(_ key: String?) -> Self? {
    guard let key, key.hasPrefix("v2:"), let source = Self(rawValue: String(key.dropFirst(3))),
          source != .migration else { return nil }
    return source
  }
}

struct AIConsentState: Equatable {
  let granted: Bool
  let recorded: Bool
  let source: AIConsentSource?
  let updatedAt: Date?

  static let `default` = AIConsentState(
    granted: false,
    recorded: false,
    source: nil,
    updatedAt: nil
  )
}

protocol AIConsentRepo {
  func getConsent(uid: String) async throws -> AIConsentState
  func setConsent(uid: String, granted: Bool, source: AIConsentSource) async throws
}

enum AIConsentRepoError: LocalizedError {
  case firebaseNotConfigured
  case invalidUserID
  case missingSnapshot

  var errorDescription: String? {
    switch self {
    case .firebaseNotConfigured:
      return "Firebase no está configurado."
    case .invalidUserID:
      return "Sesión no válida."
    case .missingSnapshot:
      return "No se pudo cargar el consentimiento de IA."
    }
  }
}

final class FirebaseAIConsentRepo: AIConsentRepo {
  private let db: Firestore?

  init(db: Firestore? = nil) {
    self.db = db
  }

  func getConsent(uid: String) async throws -> AIConsentState {
    guard FirebaseApp.app() != nil else { throw AIConsentRepoError.firebaseNotConfigured }
    guard !uid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      throw AIConsentRepoError.invalidUserID
    }

    let snapshot = try await getUserDocument(uid: uid)
    guard snapshot.exists, let data = snapshot.data() else {
      return .default
    }

    let settings = data["settings"] as? [String: Any]
    let ai = settings?["ai"] as? [String: Any]
    let grantedValue = ai?["consentGranted"] as? Bool
    let sourceValue = ai?["consentSource"] as? String
    let updatedAtValue = ai?["consentUpdatedAt"]

    let parsedSource = AIConsentSource.current(sourceValue)
    let updatedAt: Date? = {
      if let timestamp = updatedAtValue as? Timestamp { return timestamp.dateValue() }
      if let date = updatedAtValue as? Date { return date }
      return nil
    }()

    return AIConsentState(
      granted: grantedValue == true && parsedSource != nil,
      recorded: grantedValue != nil,
      source: parsedSource,
      updatedAt: updatedAt
    )
  }

  func setConsent(uid: String, granted: Bool, source: AIConsentSource) async throws {
    guard FirebaseApp.app() != nil else { throw AIConsentRepoError.firebaseNotConfigured }
    guard !uid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      throw AIConsentRepoError.invalidUserID
    }

    let db = self.db ?? Firestore.firestore()
    let ref = db.collection(FirestoreCollections.users).document(uid)
    let payload: [String: Any] = [
      "settings": [
        "ai": [
          "consentGranted": granted,
          "consentSource": source.consentKey,
          "consentUpdatedAt": FieldValue.serverTimestamp(),
        ]
      ],
      "updatedAt": FieldValue.serverTimestamp(),
    ]

    try await ref.setData(payload, mergeFields: [
      "settings.ai.consentGranted",
      "settings.ai.consentSource",
      "settings.ai.consentUpdatedAt",
      "updatedAt",
    ])
  }

  private func getUserDocument(uid: String) async throws -> DocumentSnapshot {
    let db = self.db ?? Firestore.firestore()
    let ref = db.collection(FirestoreCollections.users).document(uid)

    return try await ref.getDocument()
  }
}
