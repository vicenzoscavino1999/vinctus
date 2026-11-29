import PhotosUI
import SwiftUI
import UIKit

// MARK: - Bar

/// Row of story circles, like the web's StoriesWidget: "Tu historia" first, then friends and
/// followed people, then the YouTube Shorts of the day. Shown on Descubrir, the feed and your
/// own profile.
struct StoriesBar: View {
  @EnvironmentObject private var authVM: AuthViewModel
  @EnvironmentObject private var blockedUsers: BlockedUsersStore
  @StateObject private var vm: StoriesViewModel
  @State private var viewer: StoryViewerStart?
  @State private var photoItem: PhotosPickerItem?
  @State private var draftPhoto: StoryDraft?

  init(repo: StoriesRepo = AppRepos.stories()) {
    // Screenshot builds start every launch with nothing seen.
    let seenStore = AppRepos.isDemo ? nil : SeenStoriesStore(defaults: .standard)
    _vm = StateObject(wrappedValue: StoriesViewModel(repo: repo, seenStore: seenStore))
  }

  private var visibleGroups: [StoryGroup] {
    vm.groups.filter { !blockedUsers.isBlocked($0.ownerID) }
  }

  private var ownGroup: StoryGroup? {
    visibleGroups.first { $0.ownerID == authVM.currentUserID }
  }

  private var otherGroups: [StoryGroup] {
    visibleGroups.filter { $0.ownerID != authVM.currentUserID }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(alignment: .firstTextBaseline) {
        Text("HISTORIAS")
          .font(VinctusTokens.Typography.serif(14))
          .tracking(4)
          .foregroundStyle(VinctusTokens.Color.textMuted)
        Spacer()
        if let error = vm.errorMessage, !vm.isPublishing, draftPhoto == nil {
          Button {
            Task { await vm.load() }
          } label: {
            Label(error, systemImage: "arrow.clockwise")
              .font(.caption)
              .foregroundStyle(VinctusTokens.Color.accent)
              .lineLimit(1)
          }
          .buttonStyle(.plain)
        }
      }

      ScrollView(.horizontal, showsIndicators: false) {
        HStack(alignment: .top, spacing: 12) {
          ownCircle
          if vm.isLoading && vm.groups.isEmpty {
            ForEach(0..<4, id: \.self) { _ in
              StoryCirclePlaceholder()
            }
          }
          ForEach(otherGroups) { group in
            Button {
              open(group)
            } label: {
              StoryCircle(
                name: group.ownerName,
                photoURL: group.ownerPhotoURL,
                label: StoryCopy.circleLabel(for: group),
                ring: vm.isSeen(group) ? .seen : .unseen,
                isYouTube: group.isYouTubeShorts
              )
            }
            .buttonStyle(StoryCircleButtonStyle())
            .accessibilityLabel(accessibilityLabel(for: group))
          }
        }
        .padding(.vertical, 2)
        .padding(.horizontal, 1)
      }
    }
    .task(id: authVM.currentUserID ?? "anon") {
      viewer = nil
      draftPhoto = nil
      photoItem = nil
      vm.reset(userID: authVM.currentUserID)
      guard authVM.currentUserID != nil else { return }
      await vm.load()
      // Screenshot builds open a story with `-VinctusOpenStory shorts|people|mine`.
      if let kind = AppRepos.demoArgument("-VinctusOpenStory") {
        let group: StoryGroup?
        switch kind {
        case "mine": group = ownGroup
        case "shorts": group = otherGroups.first(where: \.isYouTubeShorts)
        default: group = otherGroups.first { !$0.isYouTubeShorts }
        }
        if let group { open(group) }
      }
    }
    .onChange(of: photoItem) { _, item in
      guard let item else { return }
      Task {
        if let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) {
          draftPhoto = StoryDraft(image: image)
        } else {
          vm.errorMessage = "No se pudo leer la imagen."
        }
        photoItem = nil
      }
    }
    .sheet(item: $draftPhoto) { draft in
      StoryComposerSheet(draft: draft, vm: vm)
    }
    .fullScreenCover(item: $viewer) { start in
      StoryViewer(groups: visibleGroups, start: start, vm: vm)
    }
  }

  /// Your circle: tap it to watch your story, or the gold "+" to add one.
  private var ownCircle: some View {
    ZStack(alignment: .topLeading) {
      Button {
        if let ownGroup { open(ownGroup) }
      } label: {
        StoryCircle(
          name: "Tú",
          photoURL: ownGroup?.ownerPhotoURL,
          label: "Tu historia",
          ring: ownGroup.map { vm.isSeen($0) ? .seen : .unseen } ?? .none
        )
      }
      .buttonStyle(StoryCircleButtonStyle())
      .disabled(ownGroup == nil)
      .accessibilityLabel(ownGroup == nil ? "Tu historia, todavía no publicaste ninguna" : "Ver tu historia")

      let isPublishing = vm.isPublishing
      PhotosPicker(selection: $photoItem, matching: .images) {
        ZStack {
          Circle()
            .fill(VinctusTokens.Color.accent)
          if isPublishing {
            ProgressView()
              .controlSize(.mini)
              .tint(.black)
          } else {
            Image(systemName: "plus")
              .font(.system(size: 12, weight: .bold))
              .foregroundStyle(.black)
          }
        }
        .frame(width: 24, height: 24)
        .overlay(Circle().stroke(VinctusTokens.Color.background, lineWidth: 3))
      }
      .disabled(isPublishing)
      .accessibilityLabel(isPublishing ? "Publicando tu historia" : "Agregar historia")
      .offset(x: StoryCircle.ringSize - 22, y: StoryCircle.ringSize - 22)
    }
  }

  private func open(_ group: StoryGroup) {
    guard let index = visibleGroups.firstIndex(where: { $0.ownerID == group.ownerID }) else { return }
    viewer = StoryViewerStart(groupIndex: index)
  }

  private func accessibilityLabel(for group: StoryGroup) -> String {
    let who = group.isYouTubeShorts ? "Short de YouTube de \(group.ownerName)" : "Historia de \(group.ownerName)"
    return vm.isSeen(group) ? "\(who), vista" : "\(who), nueva"
  }
}

/// A story bubble like the web's StoriesWidget: the photo inside a gold ring while there is
/// something new to watch, a faint one once seen. YouTube Shorts carry a small play badge.
private struct StoryCircle: View {
  enum Ring { case unseen, seen, none }

  static let ringSize: CGFloat = 68

  let name: String
  let photoURL: String?
  let label: String
  let ring: Ring
  var isYouTube = false

  var body: some View {
    VStack(spacing: 7) {
      ZStack {
        ringView
        AvatarView(name: name, photoURLString: photoURL, size: Self.ringSize - 10)
      }
      .frame(width: Self.ringSize, height: Self.ringSize)
      .overlay(alignment: .bottomTrailing) {
        if isYouTube {
          RoundedRectangle(cornerRadius: 5, style: .continuous)
            .fill(StoryCopy.youtubeRed)
            .frame(width: 22, height: 16)
            .overlay(
              Image(systemName: "play.fill")
                .font(.system(size: 8, weight: .bold))
                .foregroundStyle(.white)
            )
            .overlay(
              RoundedRectangle(cornerRadius: 5, style: .continuous)
                .stroke(VinctusTokens.Color.background, lineWidth: 2)
            )
            .offset(x: 1, y: 1)
        }
      }
      Text(label)
        .font(.caption)
        .fontWeight(ring == .unseen ? .medium : .regular)
        .foregroundStyle(ring == .unseen ? VinctusTokens.Color.textPrimary : VinctusTokens.Color.textSecondary)
        .lineLimit(1)
        .truncationMode(.tail)
        .frame(width: Self.ringSize + 10)
    }
  }

  @ViewBuilder
  private var ringView: some View {
    switch ring {
    case .unseen:
      Circle()
        .strokeBorder(
          AngularGradient(
            colors: [
              VinctusTokens.Color.accentBright,
              VinctusTokens.Color.accent,
              SwiftUI.Color(red: 0.93, green: 0.52, blue: 0.18),
              VinctusTokens.Color.accentBright,
            ],
            center: .center
          ),
          lineWidth: 2.5
        )
    case .seen:
      Circle()
        .strokeBorder(SwiftUI.Color.white.opacity(0.18), lineWidth: 1)
    case .none:
      Circle()
        .strokeBorder(SwiftUI.Color.white.opacity(0.14), style: StrokeStyle(lineWidth: 1, dash: [3, 4]))
    }
  }
}

/// The circles shrink a little under the finger.
private struct StoryCircleButtonStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed ? 0.94 : 1)
      .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
  }
}

private struct StoryCirclePlaceholder: View {
  var body: some View {
    VStack(spacing: 9) {
      Circle()
        .fill(VinctusTokens.Color.surface2)
        .frame(width: StoryCircle.ringSize, height: StoryCircle.ringSize)
      Capsule()
        .fill(VinctusTokens.Color.surface2)
        .frame(width: 44, height: 8)
    }
    .frame(width: StoryCircle.ringSize + 10)
    .accessibilityHidden(true)
  }
}

// MARK: - Composer

private struct StoryDraft: Identifiable {
  let id = UUID()
  let image: UIImage
}

/// Shows the photo as it will look in the story before publishing it.
private struct StoryComposerSheet: View {
  let draft: StoryDraft
  @ObservedObject var vm: StoriesViewModel
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      let picture = Image(uiImage: draft.image)
      ZStack {
        SwiftUI.Color.black
        SwiftUI.Color.clear
          .overlay { picture.resizable().scaledToFill().blur(radius: 40).opacity(0.55) }
          .clipped()
        picture.resizable().scaledToFit()
      }
      .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
      .overlay(
        RoundedRectangle(cornerRadius: 22, style: .continuous)
          .stroke(VinctusTokens.Color.border, lineWidth: 0.5)
      )
      .padding(.horizontal, 16)
      .padding(.top, 8)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(VinctusTokens.Color.background)
      .safeAreaInset(edge: .bottom) {
        VStack(spacing: 12) {
          Label("Tus amigos y quienes te siguen la verán durante 24 horas.", systemImage: "clock")
            .font(.footnote)
            .foregroundStyle(VinctusTokens.Color.textSecondary)
            .multilineTextAlignment(.center)
          if let error = vm.errorMessage {
            Text(error)
              .font(.footnote)
              .foregroundStyle(.red)
          }
          VButton(vm.isPublishing ? "Publicando…" : "Publicar historia") {
            Task {
              if await vm.publish(draft.image) { dismiss() }
            }
          }
          .disabled(vm.isPublishing)
        }
        .vinctusBottomBar()
      }
      .navigationTitle("Nueva historia")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancelar") { dismiss() }
            .disabled(vm.isPublishing)
        }
      }
    }
    .interactiveDismissDisabled(vm.isPublishing)
  }
}
