import FirebaseAuth
import FirebaseCore
import FirebaseFirestore
import SwiftUI

/// "Mostrar en línea" and "Mostrar última vez activo" (`presence/{uid}`), like the web's
/// `src/shared/lib/firestore/presence.ts`. The owner rewrites the whole document; with both
/// choices off it holds no time. Hiding yours doesn't hide anyone else's.
struct PresenceState: Equatable {
  var lastActiveAt: Date?
  var showOnline: Bool
  var showLastActive: Bool

  /// Someone counts as online for this long after their last heartbeat.
  static let onlineWindow: TimeInterval = 3 * 60
  /// How often an open, active app says it's still there.
  static let heartbeatInterval: TimeInterval = 2 * 60

  init(lastActiveAt: Date?, showOnline: Bool, showLastActive: Bool) {
    self.lastActiveAt = lastActiveAt
    self.showOnline = showOnline
    self.showLastActive = showLastActive
  }

  init?(data: [String: Any]?) {
    guard let data else { return nil }
    self.init(
      lastActiveAt: FirestoreValue.date(data["lastActiveAt"]),
      showOnline: (data["showOnline"] as? Bool) == true,
      showLastActive: (data["showLastActive"] as? Bool) == true
    )
  }

  /// "En línea", "Activo hace 5 min", or nil, following the person's own choices.
  func label(now: Date = Date()) -> (text: String, isOnline: Bool)? {
    guard let lastActiveAt else { return nil }
    let age = max(0, now.timeIntervalSince(lastActiveAt))
    if showOnline && age < Self.onlineWindow { return ("En línea", true) }
    guard showLastActive else { return nil }
    return ("Activo \(Self.ago(age, date: lastActiveAt))", false)
  }

  static func ago(_ seconds: TimeInterval, date: Date) -> String {
    let minutes = Int(seconds / 60)
    if minutes < 1 { return "hace un momento" }
    if minutes < 60 { return "hace \(minutes) min" }
    let hours = minutes / 60
    if hours < 24 { return "hace \(hours) h" }
    let days = hours / 24
    if days == 1 { return "ayer" }
    if days < 7 { return "hace \(days) días" }
    return "el " + date.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "es")))
  }
}

extension Notification.Name {
  /// Posted after saving "Mostrar en línea" or "Mostrar última vez activo".
  static let presenceChoicesChanged = Notification.Name("vinctus.presenceChoicesChanged")
}

protocol PresenceRepo {
  func observePresence(uid: String, onChange: @escaping (PresenceState?) -> Void) -> ChatSubscription
  /// The signed-in user's two choices, from `settings.privacy` (missing means on).
  func fetchOwnChoices() async -> (showOnline: Bool, showLastActive: Bool)?
  /// Saves that the signed-in user is active now, or leaves no time when `active` is false or
  /// they share neither choice.
  func writePresence(showOnline: Bool, showLastActive: Bool, active: Bool) async
}

/// Screenshots and previews: nobody's presence, nothing written.
struct NoPresenceRepo: PresenceRepo {
  func observePresence(uid: String, onChange: @escaping (PresenceState?) -> Void) -> ChatSubscription {
    ChatSubscription {}
  }

  func fetchOwnChoices() async -> (showOnline: Bool, showLastActive: Bool)? { nil }
  func writePresence(showOnline: Bool, showLastActive: Bool, active: Bool) async {}
}

final class FirebasePresenceRepo: PresenceRepo {
  private func signedIn() -> (Firestore, String)? {
    guard FirebaseApp.app() != nil, let uid = Auth.auth().currentUser?.uid else { return nil }
    return (Firestore.firestore(), uid)
  }

  func observePresence(uid: String, onChange: @escaping (PresenceState?) -> Void) -> ChatSubscription {
    guard FirebaseApp.app() != nil, !uid.isEmpty else { return ChatSubscription {} }
    let registration = Firestore.firestore().collection(FirestoreCollections.presence).document(uid)
      .addSnapshotListener { snapshot, _ in
        // Unreadable (blocked, a private account you don't follow) reads as no presence.
        onChange(PresenceState(data: snapshot?.data()))
      }
    return ChatSubscription { registration.remove() }
  }

  func fetchOwnChoices() async -> (showOnline: Bool, showLastActive: Bool)? {
    guard let session = signedIn() else { return nil }
    let (db, uid) = session
    guard let data = try? await db.collection(FirestoreCollections.users).document(uid).getDocument().data()
    else { return nil }
    let choices = PrivacyChoices(privacy: (data["settings"] as? [String: Any])?["privacy"] as? [String: Any])
    return (choices.showOnlineStatus, choices.showLastActive)
  }

  func writePresence(showOnline: Bool, showLastActive: Bool, active: Bool) async {
    guard let session = signedIn() else { return }
    let (db, uid) = session
    let shares = showOnline || showLastActive
    try? await db.collection(FirestoreCollections.presence).document(uid).setData([
      "lastActiveAt": active && shares ? FieldValue.serverTimestamp() : NSNull(),
      "showOnline": showOnline,
      "showLastActive": showLastActive,
      "updatedAt": FieldValue.serverTimestamp(),
    ])
  }
}

/// While the app is active, tells others the signed-in user is there (every two minutes). When
/// it goes to the background and they only share "en línea", it leaves no time behind.
@MainActor
final class PresenceHeartbeat: ObservableObject {
  private let repo: PresenceRepo
  private var choices: (showOnline: Bool, showLastActive: Bool)?
  /// Whose choices `choices` holds, so another account never reuses them.
  private var choicesOwner: String?
  private var loop: Task<Void, Never>?
  private var observer: NSObjectProtocol?

  init(repo: PresenceRepo = AppRepos.presence()) {
    self.repo = repo
    observer = NotificationCenter.default.addObserver(
      forName: .presenceChoicesChanged, object: nil, queue: .main
    ) { [weak self] note in
      guard
        let showOnline = note.userInfo?["showOnline"] as? Bool,
        let showLastActive = note.userInfo?["showLastActive"] as? Bool
      else { return }
      Task { @MainActor in
        guard let self else { return }
        self.choices = (showOnline, showLastActive)
        await self.repo.writePresence(showOnline: showOnline, showLastActive: showLastActive, active: true)
      }
    }
  }

  deinit {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    loop?.cancel()
  }

  /// Call when signed in and the app is in the foreground.
  func resume(for userID: String) {
    if choicesOwner != userID {
      choices = nil
      choicesOwner = userID
    }
    loop?.cancel()
    loop = Task { [weak self] in
      while !Task.isCancelled {
        await self?.beat()
        try? await Task.sleep(nanoseconds: UInt64(PresenceState.heartbeatInterval * 1_000_000_000))
      }
    }
  }

  private func beat() async {
    if choices == nil { choices = await repo.fetchOwnChoices() }
    guard let choices, !Task.isCancelled else { return }
    await repo.writePresence(showOnline: choices.showOnline, showLastActive: choices.showLastActive, active: true)
  }

  /// Call when the app leaves the foreground or the user signs out.
  func pause(signedOut: Bool = false) {
    loop?.cancel()
    loop = nil
    if signedOut {
      choices = nil
      choicesOwner = nil
      return
    }
    if let choices, !choices.showLastActive {
      Task { await repo.writePresence(showOnline: choices.showOnline, showLastActive: false, active: false) }
    }
  }
}

/// Someone else's presence, kept up to date while the view is on screen.
@MainActor
final class PresenceObserver: ObservableObject {
  @Published private(set) var state: PresenceState?
  private let repo: PresenceRepo
  private var subscription: ChatSubscription?
  private var observedUID: String?

  init(repo: PresenceRepo = AppRepos.presence()) {
    self.repo = repo
  }

  deinit { subscription?.cancel() }

  func observe(_ uid: String?) {
    guard uid != observedUID else { return }
    subscription?.cancel()
    state = nil
    observedUID = uid
    guard let uid, !uid.isEmpty else { return }
    subscription = repo.observePresence(uid: uid) { [weak self] state in
      Task { @MainActor in self?.state = state }
    }
  }
}

/// "En línea" with a green dot, or "Activo hace 5 min"; `fallback` (or nothing) otherwise.
struct PresenceText: View {
  let uid: String?
  var fallback: String?
  var font: Font = .caption2
  @StateObject private var observer = PresenceObserver()

  var body: some View {
    TimelineView(.periodic(from: .now, by: 30)) { context in
      content(label: observer.state?.label(now: context.date))
    }
    .task(id: uid) { observer.observe(uid) }
  }

  @ViewBuilder
  private func content(label: (text: String, isOnline: Bool)?) -> some View {
    if let label {
      HStack(spacing: 4) {
        if label.isOnline {
          Circle()
            .fill(SwiftUI.Color.green)
            .frame(width: 6, height: 6)
        }
        Text(label.text)
      }
      .font(font)
      .foregroundStyle(VinctusTokens.Color.textMuted)
      .lineLimit(1)
    } else if let fallback {
      Text(fallback)
        .font(font)
        .foregroundStyle(VinctusTokens.Color.textMuted)
        .lineLimit(1)
    }
  }
}
