import FirebaseCore
import FirebaseMessaging
import UIKit
import UserNotifications

/// Push alerts: hands Apple's push address to Firebase (PushRegistrar), shows alerts while the
/// app is open and opens what a tapped alert points to (PushRouter).
final class VinctusAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate, MessagingDelegate {
  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    FirebaseBootstrap.configureIfPossible()
    UNUserNotificationCenter.current().delegate = self
    if FirebaseApp.app() != nil, !AppRepos.isDemo {
      Messaging.messaging().delegate = self
    }
    return true
  }

  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    PushRegistrar.shared.didRegister(apnsToken: deviceToken)
  }

  func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    PushRegistrar.shared.didFailToRegister(error)
  }

  nonisolated func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {
    Task { @MainActor in await PushRegistrar.shared.tokenChanged(fcmToken) }
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification
  ) async -> UNNotificationPresentationOptions {
    let link = notification.request.content.userInfo["link"] as? String
    return await MainActor.run {
      // The bell's number changes with the activity that just arrived.
      NotificationCenter.default.post(name: .vinctusNotificationsChanged, object: nil)
      return PushRouter.shared.presentation(for: link)
    }
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse
  ) async {
    let link = response.notification.request.content.userInfo["link"] as? String
    await MainActor.run { PushRouter.shared.open(link: link) }
  }
}
