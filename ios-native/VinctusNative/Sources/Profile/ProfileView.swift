import SwiftUI

struct ProfileView: View {
  let userID: String

  @EnvironmentObject private var authVM: AuthViewModel

  private let repo: ProfileRepo
  private let chatRepo: ChatRepo
  private let contentRepo: ProfileContentRepo

  init(
    repo: ProfileRepo,
    userID: String,
    chatRepo: ChatRepo = AppRepos.chat(),
    contentRepo: ProfileContentRepo = AppRepos.profileContent()
  ) {
    self.userID = userID
    self.repo = repo
    self.chatRepo = chatRepo
    self.contentRepo = contentRepo
  }

  var body: some View {
    ProfileBodyView(repo: repo, userID: userID, chatRepo: chatRepo, contentRepo: contentRepo)
      .id("\(authVM.currentUserID ?? "anon"):\(userID)")
  }
}

private struct ProfileBodyView: View {
  let userID: String

  @StateObject private var vm: ProfileViewModel
  @EnvironmentObject private var authVM: AuthViewModel
  @EnvironmentObject private var blockedUsers: BlockedUsersStore
  @StateObject private var connection: ProfileConnectionViewModel
  @State private var isEditing = false
  @State private var followStatus: FollowStatus?
  @State private var followList: FollowListKind?
  @State private var reloadToken = 0
  @State private var followRefreshTask: Task<Void, Never>?
  @State private var tab: ProfileTab = .profile

  private let repo: ProfileRepo
  private let chatRepo: ChatRepo
  private let contentRepo: ProfileContentRepo

  init(
    repo: ProfileRepo,
    userID: String,
    chatRepo: ChatRepo,
    contentRepo: ProfileContentRepo
  ) {
    self.userID = userID
    self.repo = repo
    self.chatRepo = chatRepo
    self.contentRepo = contentRepo
    _vm = StateObject(wrappedValue: ProfileViewModel(repo: repo))
    _connection = StateObject(wrappedValue: ProfileConnectionViewModel(
      userID: userID,
      chatRepo: chatRepo,
      contentRepo: contentRepo
    ))
  }

  @State private var isUnblocking = false
  @State private var unblockError: String?

  private var isOwnProfile: Bool { userID == authVM.currentUserID }

  /// Same rule as `canViewPrivateContent` in the web's UserProfilePage.
  private func canViewContent(_ profile: UserProfile) -> Bool {
    guard isOwnProfile || blockedUsers.canShowContent(from: userID) else { return false }
    return isOwnProfile || profile.accountVisibility == .public || followStatus == .following
  }

  /// Mensaje, or "No recibe mensajes nuevos" when they only accept new chats from people they
  /// follow (Ajustes > Permitir mensajes directos off) and you have no chat with them yet.
  @ViewBuilder
  private var messageAction: some View {
    if connection.messagesClosed {
      HStack(spacing: 6) {
        Image(systemName: "bubble.left.and.exclamationmark.bubble.right")
        Text("No recibe mensajes nuevos")
          .font(.footnote.weight(.medium))
          .lineLimit(1)
          .minimumScaleFactor(0.8)
      }
      .frame(maxWidth: .infinity)
      .frame(height: 40)
      .foregroundStyle(VinctusTokens.Color.textMuted)
      .overlay(
        RoundedRectangle(cornerRadius: VinctusTokens.Radius.sm, style: .continuous)
          .stroke(VinctusTokens.Color.textMuted.opacity(0.25), lineWidth: 1)
      )
      .accessibilityElement(children: .combine)
    } else {
      Button {
        Task { await connection.openConversation() }
      } label: {
        HStack(spacing: 6) {
          if connection.isOpeningConversation {
            ProgressView()
              .controlSize(.small)
          } else {
            Image(systemName: "bubble.left.fill")
          }
          Text("Mensaje")
            .font(.subheadline.weight(.semibold))
        }
        .frame(maxWidth: .infinity)
        .frame(height: 40)
        .foregroundStyle(VinctusTokens.Color.textPrimary)
        .background(VinctusTokens.Color.surface2)
        .clipShape(RoundedRectangle(cornerRadius: VinctusTokens.Radius.sm, style: .continuous))
      }
      .buttonStyle(.plain)
      .disabled(connection.isOpeningConversation)
    }
  }

  var body: some View {
    ScrollViewReader { proxy in
    ScrollView {
      VStack(spacing: VinctusTokens.Spacing.lg) {
        if let profile = vm.profile {
          ProfileHeader(
            profile: profile,
            isOwnProfile: isOwnProfile,
            presenceUID: isOwnProfile || !blockedUsers.canShowContent(from: userID) ? nil : userID
          )
          ProfileStatsBar(profile: profile, canOpenLists: canViewContent(profile)) { followList = $0 }
          actions(profile)
          content(profile)
        } else if vm.isLoading {
          ProgressView()
            .padding(.top, 80)
        } else if let error = vm.errorMessage {
          VCard {
            VStack(alignment: .leading, spacing: VinctusTokens.Spacing.sm) {
              Text(error)
                .font(.footnote)
                .foregroundStyle(.red)
              VButton("Reintentar", variant: .secondary) {
                Task { await vm.load(userID: userID) }
              }
            }
          }
        }
      }
      .padding(VinctusTokens.Spacing.lg)
    }
    .task(id: vm.profile?.id) {
      // Screenshot builds scroll to a section with `-VinctusScrollTo <id>`.
      guard vm.profile != nil, let target = AppRepos.demoArgument("-VinctusScrollTo") else { return }
      if let targetTab = ProfileTab.containing(target) { tab = targetTab }
      try? await Task.sleep(nanoseconds: 500_000_000)
      proxy.scrollTo(target, anchor: .top)
    }
    }
    .background(VinctusTokens.Color.background)
    .navigationTitle(isOwnProfile ? "Mi perfil" : (vm.profile?.displayName ?? "Perfil"))
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        if !isOwnProfile {
          ModerationMenu(
            target: .user(userID: userID),
            authorID: userID,
            authorName: vm.profile?.displayName ?? "este usuario"
          )
        }
      }
    }
    .navigationDestination(item: $connection.openedConversationID) { conversationID in
      ConversationView(
        repo: chatRepo,
        profileRepo: repo,
        conversationID: conversationID,
        title: vm.profile?.displayName ?? "Mensajes",
        otherUserID: userID
      )
    }
    .navigationDestination(item: $followList) { kind in
      FollowListView(
        repo: contentRepo,
        profileRepo: repo,
        userID: userID,
        initialKind: kind,
        showsRequests: isOwnProfile
      )
    }
    .sheet(isPresented: $isEditing) {
      if let profile = vm.profile {
        EditProfileSheet(profile: profile, repo: repo) {
          Task { await reload() }
        }
      }
    }
    .task(id: userID) {
      await reload()
    }
    .refreshOnTabReturn {
      await reload()
    }
    .onReceive(NotificationCenter.default.publisher(for: .vinctusPostPublished)) { _ in
      guard isOwnProfile else { return }
      Task { await reload() }
    }
    .refreshable {
      await reload()
    }
    .onDisappear {
      followRefreshTask?.cancel()
    }
  }

  private func reload() async {
    await vm.load(userID: userID)
    reloadToken += 1
    await connection.loadRequests(isOwnProfile: isOwnProfile)
  }

  private func scheduleSilentCounterRefresh() {
    followRefreshTask?.cancel()
    followRefreshTask = Task {
      try? await Task.sleep(nanoseconds: 1_200_000_000)
      guard !Task.isCancelled else { return }
      await vm.refreshSilently(userID: userID)
    }
  }

  // MARK: Actions

  @ViewBuilder
  private func actions(_ profile: UserProfile) -> some View {
    if isOwnProfile {
      VStack(spacing: VinctusTokens.Spacing.sm) {
        VButton("Editar perfil", variant: .secondary) {
          isEditing = true
        }
        if connection.incomingRequestCount > 0 {
          Button { followList = .followers } label: {
            HStack(spacing: VinctusTokens.Spacing.sm) {
              Image(systemName: "person.badge.clock")
                .foregroundStyle(VinctusTokens.Color.textSecondary)
              Text("Solicitudes de seguimiento")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(VinctusTokens.Color.textPrimary)
              Spacer()
              Text("\(connection.incomingRequestCount)")
                .font(.caption.weight(.bold))
                .foregroundStyle(.black)
                .padding(.horizontal, 7)
                .frame(minWidth: 22, minHeight: 22)
                .background(Capsule().fill(VinctusTokens.Color.accent))
              Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(VinctusTokens.Color.textMuted)
            }
            .padding(.horizontal, VinctusTokens.Spacing.md)
            .frame(height: 44)
            .background(VinctusTokens.Color.surface)
            .clipShape(RoundedRectangle(cornerRadius: VinctusTokens.Radius.sm, style: .continuous))
          }
          .buttonStyle(.plain)
          .accessibilityLabel(
            connection.incomingRequestCount == 1
              ? "1 solicitud de seguimiento"
              : "\(connection.incomingRequestCount) solicitudes de seguimiento"
          )
        }
      }
    } else if blockedUsers.canShowContent(from: userID) {
      VStack(alignment: .leading, spacing: 6) {
        if connection.hasIncomingRequest {
          incomingRequestBanner(profile)
        }

        HStack(spacing: VinctusTokens.Spacing.sm) {
          FollowButton(
            targetUID: userID,
            isPrivate: profile.accountVisibility == .private,
            onStatusChange: { newValue in
              let previous = followStatus
              followStatus = newValue
              if let previous, previous != newValue, previous == .following || newValue == .following {
                scheduleSilentCounterRefresh()
              }
            }
          )

          messageAction
        }
        .task(id: profile.allowsDirectMessages) {
          await connection.checkMessagesOpen(allowsNewMessages: profile.allowsDirectMessages)
        }

        if let messageError = connection.messageError {
          Text(messageError)
            .font(.caption)
            .foregroundStyle(.red)
        }
      }
    } else {
      // Like the web: unblock right here, as well as from Ajustes > Usuarios bloqueados.
      VStack(alignment: .leading, spacing: 8) {
        Text("Bloqueaste a esta persona.")
          .font(.footnote)
          .foregroundStyle(VinctusTokens.Color.textMuted)
        Button {
          Task { await unblock() }
        } label: {
          HStack(spacing: 6) {
            if isUnblocking { ProgressView().controlSize(.small) }
            Text("Desbloquear usuario")
              .font(.subheadline.weight(.semibold))
          }
          .frame(maxWidth: .infinity)
          .frame(height: 40)
          .foregroundStyle(SwiftUI.Color.red.opacity(0.85))
          .overlay(
            RoundedRectangle(cornerRadius: VinctusTokens.Radius.sm, style: .continuous)
              .stroke(SwiftUI.Color.red.opacity(0.4), lineWidth: 1)
          )
        }
        .buttonStyle(.plain)
        .disabled(isUnblocking)
        if let unblockError {
          Text(unblockError)
            .font(.caption)
            .foregroundStyle(.red)
        }
      }
    }
  }

  private func unblock() async {
    isUnblocking = true
    unblockError = nil
    defer { isUnblocking = false }
    do {
      try await blockedUsers.unblock(userID)
    } catch {
      unblockError = "No se pudo desbloquear al usuario."
    }
  }

  /// "<nombre> quiere seguirte" with Rechazar and Aceptar, compact like the web.
  private func incomingRequestBanner(_ profile: UserProfile) -> some View {
    HStack(spacing: VinctusTokens.Spacing.sm) {
      (Text(profile.displayName).fontWeight(.semibold) + Text(" quiere seguirte"))
        .font(.subheadline)
        .foregroundStyle(VinctusTokens.Color.textPrimary)
        .lineLimit(2)
      Spacer(minLength: 4)
      Button {
        Task { await connection.answerRequest(accept: false) }
      } label: {
        Text("Rechazar")
          .font(.caption.weight(.medium))
          .padding(.horizontal, 12)
          .padding(.vertical, 7)
          .foregroundStyle(VinctusTokens.Color.textSecondary)
          .overlay(Capsule().stroke(VinctusTokens.Color.border, lineWidth: 1))
      }
      .buttonStyle(.plain)
      Button {
        Task {
          if await connection.answerRequest(accept: true) {
            scheduleSilentCounterRefresh()
          }
        }
      } label: {
        Text("Aceptar")
          .font(.caption.weight(.semibold))
          .padding(.horizontal, 12)
          .padding(.vertical, 7)
          .foregroundStyle(.black)
          .background(VinctusTokens.Color.accent, in: Capsule())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Aceptar solicitud")
    }
    .disabled(connection.isAnsweringRequest)
    .padding(.horizontal, VinctusTokens.Spacing.md)
    .padding(.vertical, 12)
    .background(VinctusTokens.Color.surface)
    .clipShape(RoundedRectangle(cornerRadius: VinctusTokens.Radius.lg, style: .continuous))
  }

  // MARK: Content

  /// Your posts come first, like the web: on your own profile "Mi perfil" holds your work and
  /// the details, "Guardados" what you saved and "Colecciones" your collections. Other people's
  /// profiles show the same order without tabs.
  @ViewBuilder
  private func content(_ profile: UserProfile) -> some View {
    if !isOwnProfile && !blockedUsers.canShowContent(from: userID) {
      EmptyView()
    } else if canViewContent(profile) {
      if isOwnProfile || !(profile.bio ?? "").isEmpty {
        ProfileAboutSection(profile: profile, isOwnProfile: isOwnProfile) { isEditing = true }
      }
      if isOwnProfile {
        StoriesBar()
        Picker("Sección del perfil", selection: $tab) {
          ForEach(ProfileTab.allCases) { item in
            Text(item.title).tag(item)
          }
        }
        .pickerStyle(.segmented)
        switch tab {
        case .profile:
          workSections(profile)
        case .saved:
          NavigationLink {
            SavedPostsView(profileRepo: repo)
          } label: {
            ProfileLinkRow(
              icon: "bookmark",
              title: "Publicaciones guardadas",
              subtitle: "Lo que guardaste del feed y de los grupos"
            )
          }
          .buttonStyle(.plain)
          ProfileSavedDebatesSection(repo: contentRepo)
        case .collections:
          ProfileCollectionsLink()
            .id("collections")
        }
      } else {
        workSections(profile)
      }
    } else {
      PrivateProfileNotice()
    }
  }

  @ViewBuilder
  private func workSections(_ profile: UserProfile) -> some View {
    ProfilePostsSection(repo: contentRepo, profileRepo: repo, userID: userID, canCreate: isOwnProfile, reloadToken: reloadToken)
      .id("posts")
    ProfileContributionsSection(repo: contentRepo, userID: userID, canEdit: isOwnProfile, reloadToken: reloadToken)
    ProfileReputationSection(reputation: profile.reputation, karma: profile.karmaByInterest)
    if isOwnProfile {
      ProfileCategoriesSection(repo: contentRepo)
        .id("categories")
    }
    ProfileDetailsSection(profile: profile, isOwnProfile: isOwnProfile)
  }
}

/// The tabs of your own profile, like the web's "Mi Perfil · Guardados · Colecciones".
enum ProfileTab: String, CaseIterable, Identifiable {
  case profile, saved, collections

  var id: String { rawValue }

  var title: String {
    switch self {
    case .profile: return "Mi perfil"
    case .saved: return "Guardados"
    case .collections: return "Colecciones"
    }
  }

  /// The tab that holds a section id used by `-VinctusScrollTo` in screenshot builds.
  static func containing(_ sectionID: String) -> ProfileTab? {
    switch sectionID {
    case "posts", "categories": return .profile
    case "saved": return .saved
    case "collections": return .collections
    default: return nil
    }
  }
}
