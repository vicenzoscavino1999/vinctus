import SwiftUI

/// A group, laid out like the web's GroupDetailView (`src/features/groups/components`): who it is
/// (icon, name, members, activity, category), what you can do (join or request, chat, edit or
/// leave in "⋯"), its latest posts and its members.
struct GroupView: View {
  @StateObject private var vm: GroupDetailViewModel
  @StateObject private var groupChat: GroupChatViewModel
  @StateObject private var connectivity = ConnectivityMonitor()
  @EnvironmentObject private var blockedUsers: BlockedUsersStore
  @EnvironmentObject private var authVM: AuthViewModel
  @State private var openedProfileID: String?
  @State private var isComposing = false
  @State private var isConfirmingLeave = false
  @State private var isEditing = false

  private let groupID: String
  private let repo: any GroupsRepo
  private let chatRepo: ChatRepo
  private let profileRepo: ProfileRepo

  init(
    repo: any GroupsRepo,
    groupID: String,
    chatRepo: ChatRepo = AppRepos.chat(),
    profileRepo: ProfileRepo = AppRepos.profile()
  ) {
    _vm = StateObject(wrappedValue: GroupDetailViewModel(repo: repo, groupID: groupID))
    _groupChat = StateObject(wrappedValue: GroupChatViewModel(groupID: groupID, chatRepo: chatRepo))
    self.groupID = groupID
    self.repo = repo
    self.chatRepo = chatRepo
    self.profileRepo = profileRepo
  }

  private var currentUserID: String? { authVM.currentUserID }
  private var isJoined: Bool { vm.membership?.isJoined == true }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 28) {
        if let detail = vm.detail {
          header(detail)
          postsSection(detail)
          membersSection(detail)
        } else if vm.isLoading {
          ProgressView()
            .frame(maxWidth: .infinity)
            .padding(.top, 80)
        }

        if let error = vm.errorMessage {
          VStack(alignment: .leading, spacing: 10) {
            Text(error)
              .font(.footnote)
              .foregroundStyle(.red)
            VButton("Reintentar", variant: .secondary) {
              Task { await vm.refresh() }
            }
          }
        }
      }
      .padding(.horizontal, 16)
      .padding(.top, 8)
      .padding(.bottom, 24)
    }
    .background(VinctusTokens.Color.background)
    .navigationTitle("")
    .navigationBarTitleDisplayMode(.inline)
    .task(id: "\(groupID):\(currentUserID ?? "anon")") {
      vm.handleConnectivityChange(connectivity.isOnline)
      await vm.refresh()
      await vm.loadMembership(uid: currentUserID)
      // Screenshot builds open the editor with `-VinctusEditGroup 1`.
      if vm.membership == .owner, AppRepos.demoArgument("-VinctusEditGroup") != nil {
        isEditing = true
      }
    }
    .sheet(isPresented: $isEditing) {
      if let detail = vm.detail {
        EditGroupSheet(detail: detail, repo: repo, ownerID: currentUserID) {
          Task { await vm.refresh() }
        }
      }
    }
    .navigationDestination(item: $groupChat.openedConversationID) { conversationID in
      ConversationView(
        repo: chatRepo,
        profileRepo: profileRepo,
        conversationID: conversationID,
        title: vm.detail?.name ?? "Grupo",
        otherUserID: nil
      )
    }
    .navigationDestination(item: $openedProfileID) { userID in
      ProfileView(repo: profileRepo, userID: userID)
    }
    .navigationDestination(isPresented: $isComposing) {
      CreatePostView(repo: AppRepos.createPost(), groupID: groupID, categoryID: vm.detail?.categoryID)
    }
    .onChange(of: isComposing) { _, composing in
      if !composing {
        Task { await vm.refresh() }
      }
    }
    .onReceive(NotificationCenter.default.publisher(for: .vinctusPostPublished)) { _ in
      Task { await vm.refresh() }
    }
    .confirmationDialog("¿Salir del grupo?", isPresented: $isConfirmingLeave, titleVisibility: .visible) {
      Button("Salir", role: .destructive) {
        Task { await vm.performMembershipAction(uid: currentUserID) }
      }
    }
    .onChange(of: connectivity.isOnline) { _, newValue in
      vm.handleConnectivityChange(newValue)
    }
    .refreshable {
      await vm.refresh()
      await vm.loadMembership(uid: currentUserID)
    }
  }

  // MARK: Header

  /// Who the group is, in a card with a soft gold light: icon, category, name, description, its
  /// numbers and the actions.
  private func header(_ detail: GroupDetail) -> some View {
    let category = detail.categoryID.flatMap { id in InterestCategory.all.first { $0.id == id } }
    return VStack(alignment: .leading, spacing: 18) {
      HStack(alignment: .center, spacing: 16) {
        GroupSquareIcon(name: detail.name, iconURL: detail.iconURL, size: 76)
        VStack(alignment: .leading, spacing: 6) {
          if let category {
            Text(category.title.uppercased())
              .font(.caption2.weight(.semibold))
              .tracking(1.4)
              .foregroundStyle(VinctusTokens.Color.accent)
              .lineLimit(1)
          }
          Text(detail.name)
            .font(VinctusTokens.Typography.serif(30))
            .foregroundStyle(VinctusTokens.Color.textPrimary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
          if detail.visibility == .private {
            Label("Grupo privado", systemImage: "lock.fill")
              .font(.caption)
              .foregroundStyle(VinctusTokens.Color.textMuted)
          }
        }
      }

      if !detail.description.isEmpty {
        Text(detail.description)
          .font(.body)
          .foregroundStyle(VinctusTokens.Color.textSecondary)
          .fixedSize(horizontal: false, vertical: true)
      }

      HStack(spacing: 10) {
        statTile(
          value: detail.memberCount,
          label: detail.memberCount == 1 ? "miembro" : "miembros",
          systemImage: "person.2.fill"
        )
        statTile(
          value: detail.postsPerWeek,
          label: detail.postsPerWeek == 1 ? "publicación esta semana" : "publicaciones esta semana",
          systemImage: "text.bubble.fill"
        )
      }
      .fixedSize(horizontal: false, vertical: true)

      actions(detail)

      if let error = vm.membershipError ?? groupChat.errorMessage {
        Text(error)
          .font(.footnote)
          .foregroundStyle(.red)
      }
    }
    .padding(18)
    .background {
      RoundedRectangle(cornerRadius: 24, style: .continuous)
        .fill(VinctusTokens.Color.surface)
        .overlay(
          RoundedRectangle(cornerRadius: 24, style: .continuous)
            .fill(
              LinearGradient(
                colors: [VinctusTokens.Color.accent.opacity(0.14), .clear],
                startPoint: .topLeading,
                endPoint: .center
              )
            )
        )
        .overlay(
          RoundedRectangle(cornerRadius: 24, style: .continuous)
            .stroke(VinctusTokens.Color.border.opacity(0.6), lineWidth: 1)
        )
    }
  }

  private func statTile(value: Int, label: String, systemImage: String) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 6) {
        Image(systemName: systemImage)
          .font(.caption)
          .foregroundStyle(VinctusTokens.Color.accent)
        Text(value.formatted())
          .font(.title3.weight(.semibold))
          .monospacedDigit()
          .foregroundStyle(VinctusTokens.Color.textPrimary)
      }
      Text(label)
        .font(.caption)
        .foregroundStyle(VinctusTokens.Color.textMuted)
        .lineLimit(2)
        .fixedSize(horizontal: false, vertical: true)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .padding(12)
    .background(VinctusTokens.Color.surface2, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    .accessibilityElement(children: .combine)
  }

  private enum ActionTone { case gold, amber, neutral }

  private func actionButton(
    _ title: String, systemImage: String? = nil, tone: ActionTone, action: @escaping () -> Void
  ) -> some View {
    Button(action: action) {
      HStack(spacing: 6) {
        if let systemImage { Image(systemName: systemImage) }
        Text(title)
      }
      .font(.subheadline.weight(.semibold))
      .lineLimit(1)
      .frame(maxWidth: .infinity)
      .frame(height: 44)
      .foregroundStyle(tone == .gold ? SwiftUI.Color.black : tone == .amber ? VinctusTokens.Color.accent : VinctusTokens.Color.textPrimary)
      .background {
        if tone == .gold {
          RoundedRectangle(cornerRadius: 12, style: .continuous).fill(VinctusTokens.Color.accent)
        } else {
          RoundedRectangle(cornerRadius: 12, style: .continuous)
            .fill(tone == .amber ? VinctusTokens.Color.accent.opacity(0.08) : VinctusTokens.Color.surface2)
            .overlay(
              RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(tone == .amber ? VinctusTokens.Color.accent.opacity(0.5) : VinctusTokens.Color.border.opacity(0.8), lineWidth: 1)
            )
        }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }

  /// Unirme or Solicitar in gold, Pendiente in amber, Unido or Tu grupo neutral; Chat; and edit or
  /// leave in "⋯", like the web.
  @ViewBuilder
  private func actions(_ detail: GroupDetail) -> some View {
    let isPrivate = detail.visibility == .private
    HStack(spacing: 10) {
      if let membership = vm.membership {
        let effective = (!isPrivate && membership == .pending) ? GroupMembershipStatus.none : membership
        switch effective {
        case .owner:
          actionButton("Tu grupo", systemImage: "checkmark", tone: .neutral) {}
            .disabled(true)
        case .member:
          actionButton("Unido", systemImage: "checkmark", tone: .neutral) {}
            .disabled(true)
        case .pending:
          actionButton("Pendiente", systemImage: "clock", tone: .amber) {}
            .disabled(true)
        case .none:
          actionButton(vm.isUpdatingMembership ? "Procesando…" : effective.buttonTitle(isPrivate: isPrivate), tone: .gold) {
            Task { await vm.performMembershipAction(uid: currentUserID) }
          }
          .disabled(vm.isUpdatingMembership)
        }
      }

      actionButton(groupChat.isOpening ? "Abriendo…" : "Chat", systemImage: "bubble.left", tone: .neutral) {
        Task { await groupChat.open() }
      }
      .disabled(!isJoined || groupChat.isOpening)
      .opacity(isJoined ? 1 : 0.5)

      if vm.membership == .owner || vm.membership == .member {
        Menu {
          if vm.membership == .owner {
            Button {
              isEditing = true
            } label: {
              Label("Editar grupo", systemImage: "pencil")
            }
          }
          if vm.membership == .member {
            Button(role: .destructive) {
              isConfirmingLeave = true
            } label: {
              Label("Salir", systemImage: "rectangle.portrait.and.arrow.right")
            }
            .disabled(vm.isUpdatingMembership)
          }
        } label: {
          Image(systemName: "ellipsis")
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(VinctusTokens.Color.textPrimary)
            .frame(width: 44, height: 44)
            .background(
              VinctusTokens.Color.surface2,
              in: RoundedRectangle(cornerRadius: 12, style: .continuous)
            )
            .overlay(
              RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(VinctusTokens.Color.border.opacity(0.8), lineWidth: 1)
            )
        }
        .accessibilityLabel("Opciones del grupo")
      }
    }
  }

  // MARK: Sections

  /// A section title in serif with, when given, its number in the system font (Playfair's
  /// old-style figures make a 0 look like an "o").
  private func sectionTitle(_ title: String, count: Int? = nil) -> some View {
    HStack(alignment: .center, spacing: 8) {
      Text(title)
        .font(VinctusTokens.Typography.serif(22))
        .foregroundStyle(VinctusTokens.Color.textPrimary)
      if let count {
        Text(count.formatted())
          .font(.caption.weight(.semibold).monospacedDigit())
          .foregroundStyle(VinctusTokens.Color.textSecondary)
          .padding(.horizontal, 8)
          .padding(.vertical, 3)
          .background(VinctusTokens.Color.surface2, in: Capsule())
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }

  private func listCard<Content: View>(@ViewBuilder content: () -> Content) -> some View {
    VStack(spacing: 0) {
      content()
    }
    .background(VinctusTokens.Color.surface, in: RoundedRectangle(cornerRadius: VinctusTokens.Radius.lg, style: .continuous))
    .overlay(
      RoundedRectangle(cornerRadius: VinctusTokens.Radius.lg, style: .continuous)
        .stroke(VinctusTokens.Color.border.opacity(0.6), lineWidth: 1)
    )
  }

  private func rowDivider(leading: CGFloat) -> some View {
    Rectangle()
      .fill(VinctusTokens.Color.border.opacity(0.7))
      .frame(height: 0.5)
      .padding(.leading, leading)
  }

  private func emptyCard(
    systemImage: String,
    title: String,
    message: String,
    actionTitle: String? = nil,
    action: (() -> Void)? = nil
  ) -> some View {
    VStack(spacing: 8) {
      Image(systemName: systemImage)
        .font(.system(size: 19, weight: .medium))
        .foregroundStyle(VinctusTokens.Color.accent)
        .frame(width: 46, height: 46)
        .background(VinctusTokens.Color.accent.opacity(0.12), in: Circle())
        .accessibilityHidden(true)
      Text(title)
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(VinctusTokens.Color.textPrimary)
        .padding(.top, 4)
      Text(message)
        .font(.footnote)
        .foregroundStyle(VinctusTokens.Color.textMuted)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
      if let actionTitle, let action {
        Button(action: action) {
          Label(actionTitle, systemImage: "plus")
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.black)
            .padding(.horizontal, 18)
            .padding(.vertical, 9)
            .background(VinctusTokens.Color.accent, in: Capsule())
        }
        .buttonStyle(.plain)
        .padding(.top, 6)
      }
    }
    .frame(maxWidth: .infinity)
    .padding(.vertical, 24)
    .padding(.horizontal, 20)
    .background(VinctusTokens.Color.surface, in: RoundedRectangle(cornerRadius: VinctusTokens.Radius.lg, style: .continuous))
    .overlay(
      RoundedRectangle(cornerRadius: VinctusTokens.Radius.lg, style: .continuous)
        .stroke(VinctusTokens.Color.border.opacity(0.6), lineWidth: 1)
    )
  }

  // MARK: Posts

  private func postsSection(_ detail: GroupDetail) -> some View {
    let isPrivateLocked = detail.visibility == .private && !isJoined
    let posts = detail.recentPosts.filter { blockedUsers.canShowContent(from: $0.authorID) }
    return VStack(alignment: .leading, spacing: 12) {
      HStack {
        sectionTitle("Publicaciones")
        Spacer()
        if isJoined, !posts.isEmpty {
          Button {
            isComposing = true
          } label: {
            Label("Publicar", systemImage: "plus")
              .font(.caption.weight(.semibold))
              .foregroundStyle(.black)
              .padding(.horizontal, 12)
              .padding(.vertical, 7)
              .background(VinctusTokens.Color.accent, in: Capsule())
          }
          .buttonStyle(.plain)
        }
      }

      if isPrivateLocked {
        emptyCard(
          systemImage: "lock.fill",
          title: "Publicaciones privadas",
          message: "Solicita acceso para ver lo que se comparte en este grupo."
        )
      } else if posts.isEmpty {
        if isJoined {
          emptyCard(
            systemImage: "square.and.pencil",
            title: "Aún no hay publicaciones",
            message: "Comparte la primera idea con el grupo.",
            actionTitle: "Publicar"
          ) {
            isComposing = true
          }
        } else {
          emptyCard(
            systemImage: "square.and.pencil",
            title: "Aún no hay publicaciones",
            message: "Únete para publicar y seguir lo que se comparte."
          )
        }
      } else {
        listCard {
          ForEach(Array(posts.enumerated()), id: \.element.id) { index, post in
            if index > 0 { rowDivider(leading: 84) }
            HStack(alignment: .center, spacing: 12) {
              NavigationLink {
                PostDetailView(
                  item: post.resolvedFeedItem,
                  profileRepo: profileRepo,
                  commentsRepo: AppRepos.postComments()
                )
              } label: {
                GroupPostRow(post: post)
              }
              .buttonStyle(.plain)

              ModerationMenu(
                target: .post(postID: post.id, authorID: post.authorID),
                authorID: post.authorID,
                authorName: post.authorName
              )
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
          }
        }
      }
    }
  }

  // MARK: Members

  private func membersSection(_ detail: GroupDetail) -> some View {
    let isPrivateLocked = detail.visibility == .private && !isJoined
    let members = detail.topMembers.filter { blockedUsers.canShowContent(from: $0.uid) }
    let notShown = max(0, detail.memberCount - members.count)
    return VStack(alignment: .leading, spacing: 12) {
      sectionTitle("Miembros", count: isPrivateLocked ? nil : detail.memberCount)

      if isPrivateLocked {
        emptyCard(
          systemImage: "person.2.fill",
          title: "Solo para miembros",
          message: "Únete para ver quién participa en el grupo."
        )
      } else if members.isEmpty {
        emptyCard(
          systemImage: "person.2.fill",
          title: "Sin miembros destacados",
          message: "Aquí verás a quienes participan en el grupo."
        )
      } else {
        listCard {
          ForEach(Array(members.enumerated()), id: \.element.id) { index, member in
            if index > 0 { rowDivider(leading: 66) }
            Button {
              openedProfileID = member.uid
            } label: {
              HStack(spacing: 12) {
                AvatarView(name: member.name, photoURLString: member.photoURL, size: 40)
                VStack(alignment: .leading, spacing: 2) {
                  Text(member.name)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(VinctusTokens.Color.textPrimary)
                    .lineLimit(1)
                  Text(Self.roleTitle(member.role))
                    .font(.caption)
                    .foregroundStyle(member.role == "admin" ? VinctusTokens.Color.accent : VinctusTokens.Color.textMuted)
                }
                Spacer()
                Image(systemName: "chevron.right")
                  .font(.caption.weight(.semibold))
                  .foregroundStyle(VinctusTokens.Color.textMuted)
                  .accessibilityHidden(true)
              }
              .padding(.horizontal, 14)
              .padding(.vertical, 10)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
          }
          if notShown > 0 {
            rowDivider(leading: 14)
            Text(notShown == 1 ? "Y 1 miembro más" : "Y \(notShown.formatted()) miembros más")
              .font(.footnote)
              .foregroundStyle(VinctusTokens.Color.textMuted)
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(.horizontal, 14)
              .padding(.vertical, 12)
          }
        }
      }
    }
  }

  static func roleTitle(_ role: String) -> String {
    switch role {
    case "admin": return "Admin"
    case "moderator": return "Moderador"
    default: return "Miembro"
    }
  }
}

/// A post of the group: thumbnail, title in serif, author, age and counters, like the web.
private struct GroupPostRow: View {
  let post: GroupPostPreview

  var body: some View {
    let item = post.resolvedFeedItem
    HStack(alignment: .center, spacing: 12) {
      ZStack {
        RoundedRectangle(cornerRadius: 12, style: .continuous)
          .fill(VinctusTokens.Color.surface2)
        if let image = item.previewImageURL {
          PostImageView(source: image)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        } else if item.hasVideo {
          Image(systemName: "play.fill")
            .foregroundStyle(VinctusTokens.Color.textMuted)
        } else {
          Text("“")
            .font(VinctusTokens.Typography.serif(28))
            .foregroundStyle(VinctusTokens.Color.accent.opacity(0.7))
        }
      }
      .frame(width: 60, height: 60)
      .clipped()

      VStack(alignment: .leading, spacing: 4) {
        Text(post.title)
          .font(VinctusTokens.Typography.serif(18))
          .foregroundStyle(VinctusTokens.Color.textPrimary)
          .lineLimit(2)
          .multilineTextAlignment(.leading)
        HStack(spacing: 10) {
          Text([post.authorName, post.createdAt.map { ConnectionsFormat.relativeAge($0) }]
            .compactMap { $0 }
            .joined(separator: " · "))
          if item.likeCount > 0 {
            Label("\(item.likeCount)", systemImage: "heart")
          }
          if item.commentCount > 0 {
            Label("\(item.commentCount)", systemImage: "bubble.left")
          }
        }
        .labelStyle(CompactLabelStyle())
        .font(.caption)
        .foregroundStyle(VinctusTokens.Color.textMuted)
        .lineLimit(1)
      }
      Spacer(minLength: 0)
    }
    .contentShape(Rectangle())
  }
}
