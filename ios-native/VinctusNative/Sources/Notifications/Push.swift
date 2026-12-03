import FirebaseAuth
import FirebaseCore
import FirebaseFirestore
import Foundation
import UserNotifications

/// Push alerts on this iPhone, like the web's (src/features/push): the server
/// (functions/src/push.ts) sends the bell's activity and chat messages to the devices saved in
/// `push_tokens/{token}`, following "Solo menciones", muted chats and blocks.

/// Where a tapped alert leads, from its `link` (the same paths as the web).
enum PushDestination: Equatable {
  case conversation(String)
  case post(String, commentID: String? = nil)
  case profile(String)

  /// Only paths inside the app: "/post/abc", "/user/abc", "/messages?conversation=abc".
  init?(link: String?) {
    guard let link, link.hasPrefix("/"), !link.hasPrefix("//"),
          let components = URLComponents(string: link)
    else { return nil }
    let parts = components.path.split(separator: "/").map(String.init)
    switch (parts.first ?? "", parts.count) {
    case ("messages", 1):
      guard let id = components.queryItems?.first(where: { $0.name == "conversation" })?.value,
            !id.isEmpty
      else { return nil }
      self = .conversation(id)
    case ("post", 2):
      self = .post(parts[1], commentID: components.queryItems?.first(where: { $0.name == "comment" })?.value)
    case ("user", 2):
      self = .profile(parts[1])
    default:
      return nil
    }
  }
}

/// Opens what a tapped alert points to. MainTabView picks the tab; Mensajes opens the chat and
/// the top bar of the open tab opens the post or the profile.
@MainActor
final class PushRouter: ObservableObject {
  static let shared = PushRouter()

  /// A tapped alert waiting for its screen. Whoever opens it sets it back to nil.
  @Published var pending: PushDestination?
  /// The chat on screen: its own messages don't show an alert while you're reading it.
  var visibleConversationID: String?

  func open(link: String?) {
    if let destination = PushDestination(link: link) { pending = destination }
  }

  func presentation(for link: String?) -> UNNotificationPresentationOptions {
    Self.presentation(for: PushDestination(link: link), visibleConversationID: visibleConversationID)
  }

  /// With the app open, alerts show as a banner, except a message of the chat you're reading.
  nonisolated static func presentation(
    for destination: PushDestination?,
    visibleConversationID: String?
  ) -> UNNotificationPresentationOptions {
    if case .conversation(let id)? = destination, id == visibleConversationID { return [] }
    return [.banner, .list, .sound]
  }
}

/// The token saved for this iPhone, and for whom.
struct PushDeviceRecord: Codable, Equatable {
  let uid: String
  let token: String
  let savedAt: Date

  static let storageKey = "vinctus-push-device"
  /// The token is saved again about once a day, so the server sends to the latest devices first.
  static let refreshInterval: TimeInterval = 24 * 60 * 60

  static func load(from defaults: UserDefaults) -> PushDeviceRecord? {
    guard let data = defaults.data(forKey: storageKey) else { return nil }
    return try? JSONDecoder().decode(PushDeviceRecord.self, from: data)
  }

  func save(to defaults: UserDefaults) {
    if let data = try? JSONEncoder().encode(self) { defaults.set(data, forKey: Self.storageKey) }
  }

  static func clear(from defaults: UserDefaults) {
    defaults.removeObject(forKey: storageKey)
  }

  enum Refresh: Equatable {
    case keep
    /// Alerts were blocked in iPhone Settings, or another account is signed in: stop them.
    case release
    case resave
  }

  /// What to do when the app opens: nothing, let the device go, or save its token again.
  static func refresh(record: PushDeviceRecord?, uid: String, authorized: Bool, now: Date) -> Refresh {
    guard let record else { return .keep }
    if record.uid != uid || !authorized { return .release }
    return now.timeIntervalSince(record.savedAt) >= refreshInterval ? .resave : .keep
  }

  /// A Firestore document id can't hold "/", and FCM tokens never do.
  static func isUsable(_ token: String) -> Bool {
    !token.isEmpty && token.count <= 1000 && !token.contains("/")
  }
}

protocol PushTokenRepo {
  /// Saves `push_tokens/{token}` for `uid` (whoever is signed in on this iPhone takes it).
  func save(token: String, uid: String) async throws
  /// Deletes this device's token document; nothing happens when it's gone or someone else's.
  @discardableResult func delete(token: String) async -> Bool
  /// Turning alerts on here also turns them on for the account, as on the web: with
  /// `settings.notifications.pushEnabled` off the server sends nothing.
  func turnOnAccountAlerts(uid: String) async
}

final class FirebasePushTokenRepo: PushTokenRepo {
  private var db: Firestore? { FirebaseApp.app() == nil ? nil : Firestore.firestore() }

  func save(token: String, uid: String) async throws {
    guard let db else { throw URLError(.cannotConnectToHost) }
    try await db.collection(FirestoreCollections.pushTokens).document(token).setData([
      "uid": uid,
      "token": token,
      "platform": "ios",
      "updatedAt": FieldValue.serverTimestamp(),
    ])
  }

  @discardableResult func delete(token: String) async -> Bool {
    guard let db, PushDeviceRecord.isUsable(token) else { return false }
    do {
      try await db.collection(FirestoreCollections.pushTokens).document(token).delete()
      return true
    } catch { return false }
  }

  func turnOnAccountAlerts(uid: String) async {
    guard let db else { return }
    let user = db.collection(FirestoreCollections.users).document(uid)
    guard let data = try? await user.getDocument().data() else { return }
    let notifications = (data["settings"] as? [String: Any])?["notifications"] as? [String: Any]
    guard notifications?["pushEnabled"] as? Bool == false else { return }
    try? await user.updateData(["settings.notifications.pushEnabled": true])
  }
}
