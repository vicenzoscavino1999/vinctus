import SwiftUI
import GoogleSignIn

@main
struct VinctusNativeApp: App {
  /// Push alerts (Apple's push address, alerts while open, tapped alerts).
  @UIApplicationDelegateAdaptor(VinctusAppDelegate.self) private var appDelegate

  init() {
    FirebaseBootstrap.configureIfPossible()
  }

  var body: some Scene {
    WindowGroup {
      RootView()
        .onOpenURL { url in
          _ = GIDSignIn.sharedInstance.handle(url)
        }
    }
  }
}
