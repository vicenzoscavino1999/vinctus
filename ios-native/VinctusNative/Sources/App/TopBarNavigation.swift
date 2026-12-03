import SwiftUI

/// Puts `VinctusTopBar` (Shared) on a screen and opens what its buttons lead to. It lives in App,
/// not Shared, because it reaches into the Feed and AI features.
private struct VinctusTopBarModifier: ViewModifier {
  @ObservedObject private var badge = NotificationBadge.shared
  /// Screenshot builds open the composer with `-VinctusOpenComposer 1`.
  @State private var isCreatingPost = AppRepos.demoArgument("-VinctusOpenComposer") != nil
  @State private var isShowingAI = false
  @State private var isShowingNotifications = false
  /// A tapped push alert about a post or a person, opened by the selected tab's top bar.
  @ObservedObject private var pushRouter = PushRouter.shared
  @Environment(\.isActiveTab) private var isActiveTab
  @State private var targetCommentID: String?
  @State private var pushedPost: FeedItem?
  @State private var pushedUserID: String?

  func body(content: Content) -> some View {
    content
      .toolbar(.hidden, for: .navigationBar)
      .safeAreaInset(edge: .top, spacing: 0) {
        VinctusTopBar(
          unreadCount: badge.count,
          onCreatePost: { isCreatingPost = true },
          onOpenAI: { isShowingAI = true },
          onOpenNotifications: { isShowingNotifications = true }
        )
      }
      .navigationDestination(isPresented: $isCreatingPost) {
        CreatePostView(repo: AppRepos.createPost())
      }
      .navigationDestination(isPresented: $isShowingAI) {
        AIHubView(repo: AppRepos.ai())
      }
      .navigationDestination(isPresented: $isShowingNotifications) {
        NotificationsView()
      }
      .navigationDestination(item: $pushedPost) { item in
        PostDetailView(item: item, profileRepo: AppRepos.profile(), commentsRepo: AppRepos.postComments(), targetCommentID: targetCommentID)
      }
      .navigationDestination(item: $pushedUserID) { userID in
        ProfileView(repo: AppRepos.profile(), userID: userID)
      }
      .onChange(of: pushRouter.pending, initial: true) { _, _ in
        openPushDestination()
      }
      .onChange(of: isActiveTab) { _, _ in
        openPushDestination()
      }
      .task {
        await badge.refresh()
      }
      .onReceive(NotificationCenter.default.publisher(for: .vinctusNotificationsChanged)) { _ in
        Task { await badge.refresh(force: true) }
      }
      .onAppear {
        // Screenshot builds open Notifications with `-VinctusOpenNotifications 1`.
        if !isShowingNotifications, AppRepos.demoArgument("-VinctusOpenNotifications") != nil {
          isShowingNotifications = true
        }
        // `-VinctusOpenAI chat|arena` opens the AI (AIHubView then opens that mode).
        if !isShowingAI, AppRepos.demoArgument("-VinctusOpenAI") != nil {
          isShowingAI = true
        }
      }
  }

  /// Opens the post or the profile of a tapped alert; a post that can't be read (deleted, or no
  /// longer visible) opens Notificaciones instead.
  private func openPushDestination() {
    guard isActiveTab else { return }
    switch pushRouter.pending {
    case .profile(let userID)?:
      pushRouter.pending = nil
      pushedUserID = userID
    case .post(let postID, let commentID)?:
      targetCommentID = commentID
      pushRouter.pending = nil
      Task {
        if let item = try? await AppRepos.notifications().fetchPost(id: postID) {
          pushedPost = item
        } else {
          isShowingNotifications = true
        }
      }
    case .conversation?, nil:
      break
    }
  }
}

extension View {
  /// Shows the Vinctus header on a tab's root screen (inside its NavigationStack).
  func vinctusTopBar() -> some View {
    modifier(VinctusTopBarModifier())
  }
}
