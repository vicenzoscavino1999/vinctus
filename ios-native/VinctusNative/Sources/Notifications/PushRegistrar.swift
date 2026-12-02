import FirebaseAuth
import FirebaseCore
import FirebaseMessaging
import UIKit
import UserNotifications

/// Turns alerts on and off on this iPhone (Ajustes > Notificaciones) and keeps its token fresh,
/// like the web's `src/features/push/api/messaging.ts`. Firebase makes a token only after the
/// person turns alerts on (FirebaseMessagingAutoInitEnabled is off in Info.plist).
@MainActor
final class PushRegistrar: ObservableObject {
  static let shared = PushRegistrar()

  enum Outcome: Equatable { case on, off, denied, failed }

  /// What iOS allows Vinctus (Ajustes del iPhone > Vinctus > Notificaciones).
  @Published private(set) var authorization: UNAuthorizationStatus = .notDetermined
  /// Whose alerts this iPhone gets, if anyone's.
  @Published private(set) var deviceOwner: String?
  @Published private(set) var isBusy = false

  /// How long to wait for Apple to give this iPhone its push address.
  static let apnsTimeout: UInt64 = 10_000_000_000

  private let repo: PushTokenRepo
  private let defaults: UserDefaults
  private var hasAPNsToken = false
  private var apnsWaiters: [UUID: CheckedContinuation<Bool, Never>] = [:]

  init(repo: PushTokenRepo = FirebasePushTokenRepo(), defaults: UserDefaults = .standard) {
    self.repo = repo
    self.defaults = defaults
    deviceOwner = PushDeviceRecord.load(from: defaults)?.uid
  }

  /// Off in screenshot builds and without Firebase.
  var isAvailable: Bool { !AppRepos.isDemo && FirebaseApp.app() != nil }

  var isBlocked: Bool { authorization == .denied }

  func isEnabled(for uid: String?) -> Bool {
    guard let uid else { return false }
    return deviceOwner == uid && Self.allowsAlerts(authorization)
  }

  nonisolated static func allowsAlerts(_ status: UNAuthorizationStatus) -> Bool {
    status == .authorized || status == .provisional || status == .ephemeral
  }

  func refreshAuthorization() async {
    let settings = await UNUserNotificationCenter.current().notificationSettings()
    authorization = settings.authorizationStatus
  }

  /// Ajustes > Notificaciones > "Avisos en este iPhone".
  func setEnabled(_ on: Bool, uid: String) async -> Outcome {
    guard isAvailable, !isBusy else { return .failed }
    isBusy = true
    defer { isBusy = false }

    guard on else {
      return await release() ? .off : .failed
    }
    let center = UNUserNotificationCenter.current()
    let granted = (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
    await refreshAuthorization()
    guard granted else { return .denied }
    guard let token = await currentToken() else { return .failed }
    do {
      try await repo.save(token: token, uid: uid)
    } catch {
      AppLog.firebase.error("push.save.failed errorType=\(AppLog.errorType(error), privacy: .public)")
      return .failed
    }
    if let previous = PushDeviceRecord.load(from: defaults), previous.uid == uid, previous.token != token {
      await repo.delete(token: previous.token)
    }
    remember(PushDeviceRecord(uid: uid, token: token, savedAt: Date()))
    await repo.turnOnAccountAlerts(uid: uid)
    return .on
  }

  /// When the app opens or comes back: saves the token again about once a day, or lets the
  /// device go when alerts were blocked or another account is signed in.
  func refresh(uid: String?) async {
    guard isAvailable, let uid, !isBusy else { return }
    await refreshAuthorization()
    let record = PushDeviceRecord.load(from: defaults)
    let action = PushDeviceRecord.refresh(
      record: record,
      uid: uid,
      authorized: Self.allowsAlerts(authorization),
      now: Date()
    )
    switch action {
    case .keep:
      // Apple asks apps that get alerts to register on every launch; it's quick.
      if record != nil { _ = await registerWithAPNs() }
    case .release:
      await release()
    case .resave:
      guard let record, let token = await currentToken() else { return }
      do {
        try await repo.save(token: token, uid: uid)
      } catch {
        return
      }
      if token != record.token { await repo.delete(token: record.token) }
      remember(PushDeviceRecord(uid: uid, token: token, savedAt: Date()))
    }
  }

  /// Firebase gave this iPhone a new token: it replaces the old one.
  func tokenChanged(_ token: String?) async {
    guard isAvailable, !isBusy, let token, PushDeviceRecord.isUsable(token),
          let record = PushDeviceRecord.load(from: defaults), record.token != token,
          Auth.auth().currentUser?.uid == record.uid
    else { return }
    do {
      try await repo.save(token: token, uid: record.uid)
    } catch {
      return
    }
    await repo.delete(token: record.token)
    remember(PushDeviceRecord(uid: record.uid, token: token, savedAt: Date()))
  }

  /// Before signing out: this iPhone stops getting that account's alerts. Firebase forgets the
  /// token, so the server drops it even when its document can no longer be deleted.
  func releaseForSignOut() {
    guard isAvailable, let record = PushDeviceRecord.load(from: defaults) else { return }
    Task { _ = await self.release(record) }
  }

  // MARK: Apple's push address (APNs), from the app delegate

  func didRegister(apnsToken: Data) {
    guard FirebaseApp.app() != nil else { return }
    Messaging.messaging().apnsToken = apnsToken
    hasAPNsToken = true
    finishAllAPNs(ok: true)
  }

  func didFailToRegister(_ error: Error) {
    AppLog.firebase.error("push.apns.failed errorType=\(AppLog.errorType(error), privacy: .public)")
    finishAllAPNs(ok: false)
  }

  // MARK: Private

  @discardableResult private func release(_ previous: PushDeviceRecord? = nil) async -> Bool {
    guard let record = previous ?? PushDeviceRecord.load(from: defaults) else { return true }
    guard PushDeviceRecord.load(from: defaults) == record else { return true }
    Messaging.messaging().isAutoInitEnabled = false
    let invalidated: Bool
    do {
      try await Messaging.messaging().deleteToken()
      invalidated = true
    } catch { invalidated = false }
    let deleted = await repo.delete(token: record.token)
    guard invalidated || deleted else { return false }
    if PushDeviceRecord.load(from: defaults) == record { forget() }
    return true
  }

  private func remember(_ record: PushDeviceRecord) {
    record.save(to: defaults)
    deviceOwner = record.uid
  }

  private func forget() {
    PushDeviceRecord.clear(from: defaults)
    deviceOwner = nil
  }

  /// The FCM token, once Apple has given this iPhone its push address.
  private func currentToken() async -> String? {
    guard await registerWithAPNs() else { return nil }
    Messaging.messaging().isAutoInitEnabled = true
    do {
      let token = try await Messaging.messaging().token()
      return PushDeviceRecord.isUsable(token) ? token : nil
    } catch {
      AppLog.firebase.error("push.token.failed errorType=\(AppLog.errorType(error), privacy: .public)")
      return nil
    }
  }

  private func registerWithAPNs() async -> Bool {
    if hasAPNsToken { return true }
    let id = UUID()
    return await withCheckedContinuation { continuation in
      apnsWaiters[id] = continuation
      UIApplication.shared.registerForRemoteNotifications()
      Task { [weak self] in
        try? await Task.sleep(nanoseconds: PushRegistrar.apnsTimeout)
        self?.finishAPNs(id, ok: false)
      }
    }
  }

  private func finishAPNs(_ id: UUID, ok: Bool) {
    apnsWaiters.removeValue(forKey: id)?.resume(returning: ok)
  }

  private func finishAllAPNs(ok: Bool) {
    let waiters = apnsWaiters
    apnsWaiters = [:]
    waiters.values.forEach { $0.resume(returning: ok) }
  }
}
