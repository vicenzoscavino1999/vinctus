import AVFoundation
import SwiftUI

struct StoryViewerStart: Identifiable {
  let groupIndex: Int
  var id: Int { groupIndex }
}

/// Full-screen story player, like the web's StoryViewerModal and laid out the way people know
/// from phone apps:
/// - tap the left third for the previous story and the rest for the next one;
/// - hold to pause (the controls step aside), swipe sideways to change person, swipe down to close;
/// - photos last 5 seconds once they are on screen, videos and YouTube Shorts play to their end.
/// StoryPlayer does the playing; this view draws it and turns touches into moves.
struct StoryViewer: View {
  let groups: [StoryGroup]
  @ObservedObject var vm: StoriesViewModel

  @EnvironmentObject private var authVM: AuthViewModel
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @StateObject private var player: StoryPlayer
  @State private var touch: StoryTouch?
  @State private var dragOffset: CGSize = .zero
  @State private var controlsHidden = false
  @State private var holdTask: Task<Void, Never>?
  @State private var isConfirmingDelete = false

  init(groups: [StoryGroup], start: StoryViewerStart, vm: StoriesViewModel) {
    self.groups = groups
    self.vm = vm
    _player = StateObject(
      wrappedValue: StoryPlayer(groups: groups, startGroup: start.groupIndex, seen: vm.seenStoryIDs)
    )
  }

  var body: some View {
    GeometryReader { proxy in
      ZStack {
        SwiftUI.Color.black
          .opacity(backdropOpacity)
          .ignoresSafeArea()

        if let story = player.story, let group = player.group {
          card(story: story, group: group, width: proxy.size.width)
            .id(group.ownerID)
            .transition(.opacity.combined(with: .scale(scale: 0.94)))
            .offset(x: dragOffset.width, y: dragOffset.height)
            .scaleEffect(cardScale, anchor: .top)
        }
      }
      .animation(.easeInOut(duration: 0.28), value: player.group?.ownerID)
    }
    .presentationBackground(.clear)
    .preferredColorScheme(.dark)
    .confirmationDialog("¿Eliminar esta historia?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
      Button("Eliminar", role: .destructive) { deleteCurrentStory() }
    } message: {
      Text("Dejará de verse para todos.")
    }
    .alert(
      "No se pudo eliminar",
      isPresented: Binding(
        get: { vm.errorMessage != nil && isOwnStory },
        set: { presented in
          if !presented { vm.errorMessage = nil }
        }
      )
    ) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(vm.errorMessage ?? "")
    }
    .onAppear {
      let stories = vm
      player.onShow = { [weak stories] story in stories?.markSeen(story) }
      player.seenStoryIDs = { [weak stories] in stories?.seenStoryIDs ?? [] }
      if let stopAt = AppRepos.demoArgument("-VinctusStoryProgress").flatMap({ Double($0) }) {
        player.pauseAt = stopAt
      }
      player.start()
    }
    .onDisappear {
      holdTask?.cancel()
      player.stop()
    }
    .onChange(of: groups) { _, newGroups in player.update(groups: newGroups) }
    .onChange(of: player.isFinished) { _, finished in
      if finished { dismiss() }
    }
    .onChange(of: scenePhase) { _, phase in
      player.setPaused(phase != .active, for: .background)
    }
    .onChange(of: isConfirmingDelete) { _, showing in
      player.setPaused(showing, for: .overlay)
    }
  }

  private var isOwnStory: Bool {
    guard let story = player.story, !story.isYouTubeShort else { return false }
    return story.ownerID == authVM.currentUserID
  }

  private var backdropOpacity: Double {
    1 - min(max(dragOffset.height, 0) / 700, 0.55)
  }

  private var cardScale: CGFloat {
    1 - min(max(dragOffset.height, 0) / 2400, 0.1)
  }

  // MARK: Card

  private func card(story: Story, group: StoryGroup, width: CGFloat) -> some View {
    ZStack {
      StoryMediaView(story: story, player: player)
        .id("\(story.id)-\(player.loadAttempt)")

      SwiftUI.Color.clear
        .contentShape(Rectangle())
        .gesture(touchGesture(width: width))
        .accessibilityElement()
        .accessibilityLabel(StoryCopy.accessibilityLabel(for: story, group: group, isOwn: isOwnStory))
        .accessibilityHint("Toca a la derecha para la siguiente historia y a la izquierda para la anterior.")
        .accessibilityAddTraits(.allowsDirectInteraction)

      VStack(spacing: 0) {
        topBar(story: story, group: group)
        Spacer(minLength: 0)
        if player.mediaState == .failed {
          failureCard(story: story)
          Spacer(minLength: 0)
        }
        bottomBar(story: story)
      }
      .opacity(controlsHidden ? 0 : 1)
      .animation(.easeOut(duration: 0.2), value: controlsHidden)
    }
    .background(VinctusTokens.Color.surface)
    .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    .overlay(
      RoundedRectangle(cornerRadius: 22, style: .continuous)
        .stroke(SwiftUI.Color.white.opacity(0.08), lineWidth: 0.5)
    )
    .padding(.horizontal, 4)
    .padding(.bottom, 4)
  }

  private func topBar(story: Story, group: StoryGroup) -> some View {
    VStack(spacing: 12) {
      StoryProgressBars(
        count: group.stories.count,
        current: player.position.story,
        progress: player.progress
      )
      .allowsHitTesting(false)
      HStack(spacing: 10) {
        StoryOwnerBadge(group: group)
          .allowsHitTesting(false)
        VStack(alignment: .leading, spacing: 1) {
          Text(StoryCopy.title(for: group, isOwn: isOwnStory))
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.white)
            .lineLimit(1)
          Text(StoryCopy.subtitle(for: story))
            .font(.caption)
            .foregroundStyle(.white.opacity(0.72))
            .lineLimit(1)
        }
        .shadow(color: .black.opacity(0.4), radius: 4, y: 1)
        .allowsHitTesting(false)
        Spacer(minLength: 8)
        if !story.isPhoto {
          StoryGlassButton(
            systemImage: player.isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill",
            label: player.isMuted ? "Activar sonido" : "Silenciar"
          ) {
            player.isMuted.toggle()
          }
        }
        moreMenu(story: story, group: group)
        StoryGlassButton(systemImage: "xmark", label: "Cerrar") { close() }
      }
    }
    .padding(.horizontal, 12)
    .padding(.top, 10)
    .padding(.bottom, 30)
    .background(
      LinearGradient(colors: [.black.opacity(0.6), .black.opacity(0)], startPoint: .top, endPoint: .bottom)
        .allowsHitTesting(false)
    )
  }

  @ViewBuilder
  private func moreMenu(story: Story, group: StoryGroup) -> some View {
    if isOwnStory {
      Menu {
        Button(role: .destructive) {
          isConfirmingDelete = true
        } label: {
          Label("Eliminar historia", systemImage: "trash")
        }
      } label: {
        StoryGlassIcon(systemImage: "ellipsis")
      }
      .accessibilityLabel("Más opciones")
    } else if !story.isYouTubeShort {
      ModerationMenu(
        target: .story(storyID: story.id, ownerID: story.ownerID),
        authorID: story.ownerID,
        authorName: group.ownerName,
        onBlocked: {
          // The person leaves the list and the viewer moves on to the next one.
          vm.excludeOwner(story.ownerID)
        },
        onInteractionChange: { active in
          player.setPaused(active, for: .overlay)
        },
        tint: .white
      )
      .frame(width: 34, height: 34)
      .background { Circle().fill(.ultraThinMaterial).opacity(0.7) }
    }
  }

  @ViewBuilder
  private func bottomBar(story: Story) -> some View {
    if let videoID = story.youtubeVideoID {
      HStack {
        Spacer()
        Link(destination: StoryCopy.youtubeURL(videoID: videoID)) {
          Label("Ver en YouTube", systemImage: "arrow.up.right")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background { Capsule().fill(.ultraThinMaterial).opacity(0.85) }
        }
      }
      .padding(.horizontal, 14)
      .padding(.top, 36)
      .padding(.bottom, 16)
      .background(bottomShade)
    } else if isOwnStory {
      HStack(spacing: 12) {
        Label(StoryCopy.timeLeft(until: story.expiresAt), systemImage: "clock")
          .font(.footnote)
          .foregroundStyle(.white.opacity(0.85))
          .shadow(color: .black.opacity(0.4), radius: 4, y: 1)
          .allowsHitTesting(false)
        Spacer()
        Button {
          isConfirmingDelete = true
        } label: {
          Label("Eliminar", systemImage: "trash")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background { Capsule().fill(.ultraThinMaterial).opacity(0.85) }
        }
        .accessibilityLabel("Eliminar historia")
      }
      .padding(.horizontal, 14)
      .padding(.top, 36)
      .padding(.bottom, 16)
      .background(bottomShade)
    }
  }

  private var bottomShade: some View {
    LinearGradient(colors: [.black.opacity(0), .black.opacity(0.55)], startPoint: .top, endPoint: .bottom)
      .allowsHitTesting(false)
  }

  private func failureCard(story: Story) -> some View {
    VStack(spacing: 14) {
      Image(systemName: story.isYouTubeShort ? "play.slash" : "exclamationmark.triangle")
        .font(.system(size: 28, weight: .light))
        .foregroundStyle(.white.opacity(0.85))
      Text(story.isYouTubeShort ? "Este video no se puede ver aquí" : "No se pudo cargar la historia")
        .font(.headline)
        .foregroundStyle(.white)
        .multilineTextAlignment(.center)
      HStack(spacing: 10) {
        if story.isYouTubeShort, let videoID = story.youtubeVideoID {
          Link(destination: StoryCopy.youtubeURL(videoID: videoID)) {
            StoryPill(title: "Ver en YouTube", prominent: true)
          }
        } else {
          Button { player.retry() } label: {
            StoryPill(title: "Reintentar", prominent: true)
          }
          .buttonStyle(.plain)
        }
        if player.hasNext {
          Button { player.next() } label: {
            StoryPill(title: "Siguiente", prominent: false)
          }
          .buttonStyle(.plain)
        }
      }
    }
    .padding(24)
    .frame(maxWidth: 320)
    .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    .padding(.horizontal, 24)
  }

  // MARK: Touches

  /// One gesture for everything, so taps, holds and swipes never fight each other: a quick touch
  /// moves on, a longer one only pauses, and a swipe changes person or closes.
  private func touchGesture(width: CGFloat) -> some Gesture {
    DragGesture(minimumDistance: 0)
      .onChanged { value in
        if touch == nil {
          touch = StoryTouch(start: Date())
          player.setPaused(true, for: .holding)
          holdTask?.cancel()
          holdTask = Task {
            try? await Task.sleep(nanoseconds: 250_000_000)
            guard !Task.isCancelled, touch?.axis == nil else { return }
            controlsHidden = true
          }
        }
        let move = value.translation
        if touch?.axis == nil, max(abs(move.width), abs(move.height)) > 12 {
          touch?.axis = abs(move.height) > abs(move.width) ? .vertical : .horizontal
          controlsHidden = false
        }
        switch touch?.axis {
        case .vertical:
          dragOffset = CGSize(width: 0, height: max(move.height, 0))
        case .horizontal:
          // Resists at the ends, where there's no one to move to.
          let canMove = move.width < 0 ? player.hasNextPerson : player.hasPreviousPerson
          dragOffset = CGSize(width: canMove ? move.width * 0.6 : move.width * 0.2, height: 0)
        case nil:
          break
        }
      }
      .onEnded { value in
        let held = Date().timeIntervalSince(touch?.start ?? Date())
        let axis = touch?.axis
        touch = nil
        holdTask?.cancel()
        controlsHidden = false
        player.setPaused(false, for: .holding)

        let move = value.translation
        let predicted = value.predictedEndTranslation
        switch axis {
        case .vertical:
          if move.height > 120 || predicted.height > 360 {
            close()
          } else {
            withAnimation(.spring(response: 0.32, dampingFraction: 0.82)) { dragOffset = .zero }
          }
        case .horizontal:
          withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) { dragOffset = .zero }
          if move.width < -70 || predicted.width < -220 {
            if player.hasNextPerson { player.nextPerson() }
          } else if move.width > 70 || predicted.width > 220 {
            if player.hasPreviousPerson { player.previousPerson() }
          }
        case nil:
          // A hold only pauses; a tap moves.
          guard held < 0.3 else { return }
          if value.location.x < width / 3 {
            player.previous()
          } else {
            player.next()
          }
        }
      }
  }

  private func close() {
    holdTask?.cancel()
    player.stop()
    dismiss()
  }

  private func deleteCurrentStory() {
    guard let story = player.story else { return }
    player.setPaused(true, for: .overlay)
    Task {
      // On success the list changes and the viewer moves on (or closes if nothing is left).
      _ = await vm.delete(story)
      player.setPaused(false, for: .overlay)
    }
  }
}

private struct StoryTouch {
  enum Axis { case horizontal, vertical }
  let start: Date
  var axis: Axis?
}

extension StoryPlayer {
  var hasNextPerson: Bool { StoryNavigation.nextGroup(from: position, in: groups) != nil }
  var hasPreviousPerson: Bool { StoryNavigation.previousGroup(from: position, in: groups) != nil }
}

// MARK: - Media

/// The story itself: a photo over a soft blurred copy of it (so any shape fills the screen), a
/// video, or a YouTube Short. While it loads, a spinner sits over the blurred preview.
private struct StoryMediaView: View {
  let story: Story
  @ObservedObject var player: StoryPlayer

  var body: some View {
    ZStack {
      SwiftUI.Color.black
      if let videoID = story.youtubeVideoID {
        YouTubeStoryPlayer(
          videoID: videoID,
          isPaused: player.isPaused,
          isMuted: player.isMuted,
          restartCount: player.restartCount
        ) { event in
          player.youtube(event, storyID: story.id)
        }
        // YouTube's own loading screen stays under a soft copy of the video's picture until it plays.
        StoryBackdrop(url: URL(string: "https://i.ytimg.com/vi/\(videoID)/hqdefault.jpg"))
          .opacity(player.mediaState == .playing ? 0 : 1)
          .animation(.easeOut(duration: 0.25), value: player.mediaState)
          .allowsHitTesting(false)
      } else if story.mediaType == .video {
        if let avPlayer = player.avPlayer {
          StoryVideoSurface(player: avPlayer)
        }
      } else {
        StoryPhoto(
          url: URL(string: story.mediaURL),
          onLoad: { player.mediaDidLoad(storyID: story.id) },
          onFail: { player.mediaDidFail(storyID: story.id) }
        )
      }
      if player.mediaState == .loading {
        ProgressView()
          .controlSize(.large)
          .tint(.white)
          .allowsHitTesting(false)
      }
    }
  }
}

private struct StoryPhoto: View {
  let url: URL?
  let onLoad: @MainActor () -> Void
  let onFail: @MainActor () -> Void
  @State private var image: UIImage?

  init(url: URL?, onLoad: @escaping @MainActor () -> Void, onFail: @escaping @MainActor () -> Void) {
    self.url = url
    self.onLoad = onLoad
    self.onFail = onFail
    _image = State(initialValue: url.flatMap { StoryImageCache.shared.cached($0) })
  }

  var body: some View {
    ZStack {
      if let image {
        StoryFramedImage(image: image)
          .transition(.opacity)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .task(id: url) {
      if image != nil {
        onLoad()
        return
      }
      guard let url, let loaded = await StoryImageCache.shared.image(for: url) else {
        onFail()
        return
      }
      withAnimation(.easeOut(duration: 0.2)) { image = loaded }
      onLoad()
    }
  }
}

/// A photo in the story frame. When its shape is close to the screen's it fills the frame,
/// trimming a little at the edges like phone stories do; otherwise it is shown whole over a
/// blurred, darker copy that fills the rest.
private struct StoryFramedImage: View {
  let image: UIImage

  var body: some View {
    GeometryReader { proxy in
      let picture = Image(uiImage: image)
      ZStack {
        if StoryFraming.fills(imageSize: image.size, frame: proxy.size) {
          picture.resizable().scaledToFill()
            .frame(width: proxy.size.width, height: proxy.size.height)
            .clipped()
        } else {
          SwiftUI.Color.clear
            .overlay {
              picture.resizable().scaledToFill()
                .blur(radius: 40)
                .opacity(0.55)
            }
            .clipped()
          picture.resizable().scaledToFit()
        }
      }
      .frame(width: proxy.size.width, height: proxy.size.height)
    }
  }
}

enum StoryFraming {
  /// A photo fills the frame when that trims at most 15% of it.
  static func fills(imageSize: CGSize, frame: CGSize) -> Bool {
    guard imageSize.width > 0, imageSize.height > 0, frame.width > 0, frame.height > 0 else { return false }
    let imageRatio = imageSize.width / imageSize.height
    let frameRatio = frame.width / frame.height
    return min(imageRatio, frameRatio) / max(imageRatio, frameRatio) >= 0.85
  }
}

/// The preview picture of a YouTube Short, while the player gets ready.
private struct StoryBackdrop: View {
  let url: URL?
  @State private var image: UIImage?

  var body: some View {
    ZStack {
      SwiftUI.Color.black
      if let image {
        SwiftUI.Color.clear
          .overlay { Image(uiImage: image).resizable().scaledToFill().blur(radius: 40).opacity(0.5) }
          .clipped()
      }
    }
    .task(id: url) {
      guard let url else { return }
      image = await StoryImageCache.shared.image(for: url)
    }
  }
}

/// A video story without player controls (the story has its own).
private struct StoryVideoSurface: UIViewRepresentable {
  let player: AVPlayer

  func makeUIView(context: Context) -> PlayerView {
    let view = PlayerView()
    view.backgroundColor = .clear
    view.playerLayer.videoGravity = .resizeAspect
    view.playerLayer.player = player
    return view
  }

  func updateUIView(_ view: PlayerView, context: Context) {
    if view.playerLayer.player !== player {
      view.playerLayer.player = player
    }
  }

  final class PlayerView: UIView {
    override static var layerClass: AnyClass { AVPlayerLayer.self }
    // swiftlint:disable:next force_cast
    var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
  }
}

// MARK: - Pieces

/// One thin bar per story of the person: full for the ones seen, filling for the current one.
private struct StoryProgressBars: View {
  let count: Int
  let current: Int
  let progress: Double

  var body: some View {
    HStack(spacing: 4) {
      ForEach(0..<max(count, 1), id: \.self) { index in
        GeometryReader { proxy in
          Capsule()
            .fill(SwiftUI.Color.white.opacity(0.3))
            .overlay(alignment: .leading) {
              Capsule()
                .fill(SwiftUI.Color.white)
                .frame(width: proxy.size.width * fill(index))
            }
        }
        .frame(height: 2.5)
      }
    }
    .shadow(color: .black.opacity(0.3), radius: 2, y: 1)
    // Smooth while filling; a new story starts empty at once.
    .animation(progress == 0 ? nil : .linear(duration: 0.1), value: progress)
    .accessibilityElement()
    .accessibilityLabel("Historia \(current + 1) de \(max(count, 1))")
  }

  private func fill(_ index: Int) -> CGFloat {
    if index < current { return 1 }
    if index > current { return 0 }
    return CGFloat(min(max(progress, 0), 1))
  }
}

/// The person's photo, or a red play badge for YouTube Shorts (whose "photo" would be a crop of
/// the video).
private struct StoryOwnerBadge: View {
  let group: StoryGroup

  var body: some View {
    if group.isYouTubeShorts {
      RoundedRectangle(cornerRadius: 10, style: .continuous)
        .fill(StoryCopy.youtubeRed)
        .frame(width: 34, height: 34)
        .overlay(
          Image(systemName: "play.fill")
            .font(.system(size: 13, weight: .bold))
            .foregroundStyle(.white)
        )
        .accessibilityHidden(true)
    } else {
      AvatarView(name: group.ownerName, photoURLString: group.ownerPhotoURL, size: 34)
        .overlay(Circle().stroke(SwiftUI.Color.white.opacity(0.85), lineWidth: 1.5))
        .accessibilityHidden(true)
    }
  }
}

private struct StoryGlassIcon: View {
  let systemImage: String

  var body: some View {
    Image(systemName: systemImage)
      .font(.system(size: 14, weight: .semibold))
      .foregroundStyle(.white)
      .frame(width: 34, height: 34)
      .background { Circle().fill(.ultraThinMaterial).opacity(0.7) }
      .contentShape(Circle())
  }
}

private struct StoryGlassButton: View {
  let systemImage: String
  let label: String
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      StoryGlassIcon(systemImage: systemImage)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }
}

private struct StoryPill: View {
  let title: String
  let prominent: Bool

  var body: some View {
    Text(title)
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(prominent ? SwiftUI.Color.black : SwiftUI.Color.white)
      .padding(.horizontal, 18)
      .padding(.vertical, 10)
      .background(
        Capsule().fill(prominent ? SwiftUI.Color.white : SwiftUI.Color.white.opacity(0.16))
      )
  }
}

// MARK: - Words

/// What the viewer and the story bar say.
enum StoryCopy {
  static let youtubeRed = SwiftUI.Color(red: 1, green: 0, blue: 0)

  static func title(for group: StoryGroup, isOwn: Bool) -> String {
    if isOwn { return "Tu historia" }
    let name = group.ownerName.trimmingCharacters(in: .whitespacesAndNewlines)
    return name.isEmpty ? "Usuario" : name
  }

  /// When it was posted. YouTube Shorts say where they come from instead: their time in the
  /// list is made up (the web spreads them over the day), so it isn't shown as a real time.
  static func subtitle(for story: Story, now: Date = Date()) -> String {
    story.isYouTubeShort ? "Short de YouTube" : relativeTime(story.createdAt, now: now)
  }

  /// "Ahora", "Hace 12 min", "Hace 3 h", like the web viewer.
  static func relativeTime(_ date: Date, now: Date = Date()) -> String {
    let minutes = max(Int(now.timeIntervalSince(date) / 60), 0)
    if minutes < 1 { return "Ahora" }
    if minutes < 60 { return "Hace \(minutes) min" }
    return "Hace \(minutes / 60) h"
  }

  /// How long your story stays up: "Quedan 22 h", "Quedan 40 min".
  static func timeLeft(until expiry: Date, now: Date = Date()) -> String {
    let minutes = Int(expiry.timeIntervalSince(now) / 60)
    if minutes < 1 { return "Desaparece en un momento" }
    if minutes < 60 { return "Quedan \(minutes) min" }
    return "Quedan \(minutes / 60) h"
  }

  /// Under a circle of the bar: the first name of a person, the whole name of a channel.
  static func circleLabel(for group: StoryGroup) -> String {
    if group.isYouTubeShorts { return group.ownerName }
    return group.ownerName.split(separator: " ").first.map(String.init) ?? group.ownerName
  }

  static func youtubeURL(videoID: String) -> URL {
    var components = URLComponents(string: "https://www.youtube.com/watch")!
    components.queryItems = [URLQueryItem(name: "v", value: videoID)]
    return components.url!
  }

  static func accessibilityLabel(for story: Story, group: StoryGroup, isOwn: Bool, now: Date = Date()) -> String {
    let kind: String
    if story.isYouTubeShort {
      kind = "Video de YouTube"
    } else {
      kind = story.mediaType == .video ? "Video" : "Foto"
    }
    return "\(title(for: group, isOwn: isOwn)), \(kind), \(subtitle(for: story, now: now))"
  }
}
