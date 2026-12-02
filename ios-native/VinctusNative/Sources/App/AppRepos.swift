import Foundation

/// The one place that creates the app's data sources. Screens and view models receive a repo
/// through their initializer (defaulting to these factories) instead of creating a Firebase repo
/// themselves, so every data source can be swapped in one spot.
///
/// Builds made by the screenshot workflow (.github/workflows/ios-screenshots.yml) compile with
/// `SCREENSHOTS` and, when launched with `-VinctusDemo`, skip sign-in and use the sample repos
/// (`Sample…Repo.swift` in each feature folder, see DemoData.swift), so screens can be reviewed
/// without a Firebase account.
enum AppRepos {
  static var isDemo: Bool {
    #if SCREENSHOTS
    return ProcessInfo.processInfo.arguments.contains("-VinctusDemo")
    #else
    return false
    #endif
  }

  /// The signed-in user in demo mode (the sample chats use it for "my" messages).
  static let demoUserID = "me"

  /// Launch argument value after `name`, e.g. `-VinctusTab messages`. Screenshot builds only.
  static func demoArgument(_ name: String) -> String? {
    guard isDemo else { return nil }
    let args = ProcessInfo.processInfo.arguments
    guard let index = args.firstIndex(of: name), index + 1 < args.count else { return nil }
    return args[index + 1]
  }

  // MARK: Repos with sample data in demo mode

  static func discover() -> DiscoverRepo {
    #if SCREENSHOTS
    if isDemo { return SampleDiscoverRepo() }
    #endif
    return FirebaseDiscoverRepo()
  }

  static func groupNames() -> GroupNamesRepo {
    #if SCREENSHOTS
    if isDemo { return SampleGroupNamesRepo() }
    #endif
    return FirebaseGroupNamesRepo()
  }

  static func groups() -> any GroupsRepo {
    #if SCREENSHOTS
    if isDemo { return SampleGroupsRepo() }
    #endif
    return FirebaseGroupsRepo()
  }

  static func profile() -> ProfileRepo {
    #if SCREENSHOTS
    if isDemo { return SampleProfileRepo() }
    #endif
    return FirebaseProfileRepo()
  }

  static func feed() -> FeedRepo {
    #if SCREENSHOTS
    if isDemo { return SampleFeedRepo() }
    #endif
    return FirebaseFeedRepo()
  }

  static func profileContent() -> ProfileContentRepo {
    #if SCREENSHOTS
    if isDemo { return SampleProfileContentRepo() }
    #endif
    return FirebaseProfileContentRepo()
  }

  static func chat() -> ChatRepo {
    #if SCREENSHOTS
    if isDemo { return SampleChatRepo() }
    #endif
    return FirebaseChatRepo()
  }

  static func stories() -> StoriesRepo {
    #if SCREENSHOTS
    if isDemo { return SampleStoriesRepo() }
    #endif
    return FirebaseStoriesRepo()
  }

  static func collections() -> CollectionsRepo {
    #if SCREENSHOTS
    if isDemo { return SampleCollectionsRepo() }
    #endif
    return FirebaseCollectionsRepo()
  }

  static func connections() -> ConnectionsRepo {
    #if SCREENSHOTS
    if isDemo { return SampleConnectionsRepo() }
    #endif
    return FirebaseConnectionsRepo()
  }

  static func publicDebates() -> PublicDebatesRepo {
    #if SCREENSHOTS
    if isDemo { return SamplePublicDebatesRepo() }
    #endif
    return FirebasePublicDebatesRepo()
  }

  static func notifications() -> NotificationsRepo {
    #if SCREENSHOTS
    if isDemo { return SampleNotificationsRepo() }
    #endif
    return FirebaseNotificationsRepo()
  }

  // MARK: Repos without sample data

  static func auth() -> AuthRepo { FirebaseAuthRepo() }
  static func profileBootstrap() -> UserProfileBootstrapRepo { FirebaseUserProfileBootstrapRepo() }
  static func createPost() -> any CreatePostRepo { FirebaseCreatePostRepo() }
  static func postComments() -> any PostCommentsRepo {
    #if SCREENSHOTS
    if isDemo { return SamplePostCommentsRepo() }
    #endif
    return FirebasePostCommentsRepo()
  }
  static func engagement() -> EngagementRepo {
    #if SCREENSHOTS
    if isDemo { return SampleEngagementRepo() }
    #endif
    return FirebaseEngagementRepo()
  }
  static func savedPosts() -> any SavedPostsRepo {
    #if SCREENSHOTS
    if isDemo { return SampleSavedPostsRepo() }
    #endif
    return FirebaseSavedPostsRepo()
  }
  static func moderation() -> ModerationRepo {
    #if SCREENSHOTS
    if isDemo { return SampleModerationRepo() }
    #endif
    return FirebaseModerationRepo()
  }
  static func ai() -> AIRepo {
    #if SCREENSHOTS
    if isDemo { return SampleAIRepo() }
    #endif
    return FirebaseAIRepo()
  }

  static func aiConsent() -> AIConsentRepo {
    #if SCREENSHOTS
    if isDemo { return SampleAIConsentRepo() }
    #endif
    return FirebaseAIConsentRepo()
  }
  static func accountSecurity() -> AccountSecurityRepo { FirebaseAccountSecurityRepo() }
  static func presence() -> PresenceRepo {
    isDemo ? NoPresenceRepo() : FirebasePresenceRepo()
  }
  static func deleteAccount() -> DeleteAccountRepo { FirebaseDeleteAccountRepo() }
}
