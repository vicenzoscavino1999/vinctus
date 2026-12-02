import AVFoundation
import Combine
import Foundation
import UIKit

/// Which person (group) and which of their stories the viewer shows.
struct StoryPosition: Equatable {
  var group: Int
  var story: Int
}

/// Moving through stories like the web's StoryViewerModal: one person's stories in order, then the
/// next person. People without stories are skipped.
enum StoryNavigation {
  static func next(from position: StoryPosition, in groups: [StoryGroup]) -> StoryPosition? {
    guard groups.indices.contains(position.group) else { return nil }
    if position.story + 1 < groups[position.group].stories.count {
      return StoryPosition(group: position.group, story: position.story + 1)
    }
    return nextGroup(from: position, in: groups)
  }

  static func previous(from position: StoryPosition, in groups: [StoryGroup]) -> StoryPosition? {
    guard groups.indices.contains(position.group) else { return nil }
    if position.story > 0 {
      return StoryPosition(group: position.group, story: position.story - 1)
    }
    guard let index = previousGroupIndex(before: position.group, in: groups) else { return nil }
    return StoryPosition(group: index, story: groups[index].stories.count - 1)
  }

  /// The next person, at the first story they haven't seen.
  static func nextGroup(from position: StoryPosition, in groups: [StoryGroup], seen: Set<String> = []) -> StoryPosition? {
    var index = max(position.group + 1, 0)
    while index < groups.count {
      if !groups[index].stories.isEmpty {
        return StoryPosition(group: index, story: startIndex(of: groups[index], seen: seen))
      }
      index += 1
    }
    return nil
  }

  /// The previous person, at the first story they haven't seen.
  static func previousGroup(from position: StoryPosition, in groups: [StoryGroup], seen: Set<String> = []) -> StoryPosition? {
    guard let index = previousGroupIndex(before: position.group, in: groups) else { return nil }
    return StoryPosition(group: index, story: startIndex(of: groups[index], seen: seen))
  }

  /// A person's stories start at the first one not seen yet, or at the first when all were seen.
  static func startIndex(of group: StoryGroup, seen: Set<String>) -> Int {
    group.stories.firstIndex { !seen.contains($0.id) } ?? 0
  }

  private static func previousGroupIndex(before index: Int, in groups: [StoryGroup]) -> Int? {
    var candidate = min(index, groups.count) - 1
    while candidate >= 0 {
      if !groups[candidate].stories.isEmpty { return candidate }
      candidate -= 1
    }
    return nil
  }
}

/// Why a story is paused. Several can hold at once (a finger on the screen while the app goes to
/// the background), and the story only plays again when none is left.
enum StoryPauseReason: Hashable {
  /// A finger is on the story.
  case holding
  /// A menu, sheet or confirmation is open over it.
  case overlay
  /// The app is not on screen.
  case background
}

enum StoryMediaState: Equatable {
  case loading
  case playing
  case failed
}

/// Plays the stories of the viewer: where it is, the progress bar, pausing, and what each kind of
/// story needs. Photos count their 5 seconds only once they are on screen, videos follow their
/// own time, and YouTube Shorts report their time from the player page (YouTubeStoryPlayer), so
/// all three fill the bar and move on by themselves.
@MainActor
final class StoryPlayer: ObservableObject {
  static let photoDuration: TimeInterval = 5

  @Published private(set) var groups: [StoryGroup]
  @Published private(set) var position: StoryPosition
  @Published private(set) var progress: Double = 0
  @Published private(set) var mediaState: StoryMediaState = .loading
  @Published private(set) var pauseReasons: Set<StoryPauseReason> = []
  /// Sound of videos and YouTube Shorts; it stays as chosen while the viewer is open.
  @Published var isMuted = false {
    didSet { avPlayer?.isMuted = isMuted }
  }
  /// Goes up to start the current story over (the YouTube page seeks back to 0).
  @Published private(set) var restartCount = 0
  /// Goes up on "Reintentar" so the media loads again.
  @Published private(set) var loadAttempt = 0
  /// Player of a video story; nil for photos and YouTube Shorts.
  @Published private(set) var avPlayer: AVPlayer?
  /// The last story ended or the list ran out: the viewer closes.
  @Published private(set) var isFinished = false

  /// Called when a story comes on screen (to mark it seen).
  var onShow: (@MainActor (Story) -> Void)?
  /// Stories already seen, so moving to another person starts at their first new story.
  var seenStoryIDs: @MainActor () -> Set<String> = { [] }
  /// Screenshot builds stop the bar here, so the picture shows a story halfway.
  var pauseAt: Double?

  private var isStarted = false
  private var ticker: Task<Void, Never>?
  private var timeObserver: Any?
  private var videoObservers: Set<AnyCancellable> = []

  init(groups: [StoryGroup], startGroup: Int, seen: Set<String> = []) {
    self.groups = groups
    let group = min(max(startGroup, 0), max(groups.count - 1, 0))
    let story = groups.indices.contains(group) ? StoryNavigation.startIndex(of: groups[group], seen: seen) : 0
    position = StoryPosition(group: group, story: story)
  }

  var group: StoryGroup? {
    groups.indices.contains(position.group) ? groups[position.group] : nil
  }

  var story: Story? {
    guard let group, group.stories.indices.contains(position.story) else { return nil }
    return group.stories[position.story]
  }

  var isPaused: Bool { !pauseReasons.isEmpty }

  var hasNext: Bool { StoryNavigation.next(from: position, in: groups) != nil }

  // MARK: Life cycle

  func start() {
    guard !isStarted else { return }
    isStarted = true
    show()
  }

  func stop() {
    isStarted = false
    ticker?.cancel()
    ticker = nil
    tearDownVideo()
  }

  func setPaused(_ paused: Bool, for reason: StoryPauseReason) {
    guard pauseReasons.contains(reason) != paused else { return }
    if paused {
      pauseReasons.insert(reason)
    } else {
      pauseReasons.remove(reason)
    }
    applyVideoPlayback()
  }

  // MARK: Moving

  func next() {
    move(to: StoryNavigation.next(from: position, in: groups))
  }

  /// The previous story; at the very first one, it starts over.
  func previous() {
    if let target = StoryNavigation.previous(from: position, in: groups) {
      move(to: target)
    } else {
      restart()
    }
  }

  func nextPerson() {
    move(to: StoryNavigation.nextGroup(from: position, in: groups, seen: seenStoryIDs()))
  }

  func previousPerson() {
    if let target = StoryNavigation.previousGroup(from: position, in: groups, seen: seenStoryIDs()) {
      move(to: target)
    } else {
      restart()
    }
  }

  func restart() {
    progress = 0
    restartCount += 1
    if let avPlayer {
      Task { _ = await Self.rewind(avPlayer) }
    }
    applyVideoPlayback()
  }

  /// Back to the very first frame: a plain seek can stop at the nearest keyframe instead.
  static func rewind(_ player: AVPlayer) async -> Bool {
    await player.seek(to: .zero, toleranceBefore: .zero, toleranceAfter: .zero)
  }

  func retry() {
    loadAttempt += 1
    show()
  }

  /// Keeps the viewer in place when the list changes under it: a story deleted, a person blocked.
  /// The same story keeps playing; if it is gone, the next one comes on; if nothing is left, it closes.
  func update(groups newGroups: [StoryGroup]) {
    guard newGroups != groups else { return }
    let currentID = story?.id
    let currentOwner = group?.ownerID
    groups = newGroups

    if let currentID,
      let groupIndex = newGroups.firstIndex(where: { $0.stories.contains { $0.id == currentID } }),
      let storyIndex = newGroups[groupIndex].stories.firstIndex(where: { $0.id == currentID })
    {
      position = StoryPosition(group: groupIndex, story: storyIndex)
      return
    }
    if let currentOwner,
      let groupIndex = newGroups.firstIndex(where: { $0.ownerID == currentOwner }),
      !newGroups[groupIndex].stories.isEmpty
    {
      position = StoryPosition(group: groupIndex, story: min(position.story, newGroups[groupIndex].stories.count - 1))
      return show()
    }
    let from = min(position.group, newGroups.count)
    if let groupIndex = (from..<newGroups.count).first(where: { !newGroups[$0].stories.isEmpty }) {
      position = StoryPosition(group: groupIndex, story: 0)
      show()
    } else {
      finish()
    }
  }

  private func move(to target: StoryPosition?) {
    guard let target else { return finish() }
    position = target
    show()
  }

  private func finish() {
    stop()
    isFinished = true
  }

  // MARK: Media

  /// The photo is on screen: its 5 seconds start now.
  func mediaDidLoad(storyID: String) {
    guard storyID == story?.id, mediaState != .playing else { return }
    mediaState = .playing
    if isStarted, story?.isPhoto == true {
      startTicker()
    }
  }

  func mediaDidFail(storyID: String) {
    guard storyID == story?.id else { return }
    mediaState = .failed
    ticker?.cancel()
    ticker = nil
  }

  /// What the YouTube page reports.
  func youtube(_ event: YouTubeStoryEvent, storyID: String) {
    guard storyID == story?.id else { return }
    switch event {
    case .playing:
      mediaState = .playing
    case let .time(current, duration):
      if current > 0, mediaState == .loading {
        mediaState = .playing
      }
      if duration > 0 {
        progress = min(max(current / duration, 0), 1)
      }
    case .ended:
      next()
    case .failed:
      mediaState = .failed
    }
  }

  /// Fills the bar of a photo by `seconds` of watching (the ticker calls it about 20 times a
  /// second); nothing moves while it loads or is paused.
  func tick(_ seconds: TimeInterval) {
    guard mediaState == .playing, !isPaused, story?.isPhoto == true else { return }
    progress = min(progress + seconds / Self.photoDuration, 1)
    if let pauseAt, progress >= pauseAt {
      self.pauseAt = nil
      setPaused(true, for: .overlay)
      return
    }
    if progress >= 1 {
      next()
    }
  }

  private func show() {
    ticker?.cancel()
    ticker = nil
    tearDownVideo()
    progress = 0
    mediaState = .loading
    guard isStarted, let story else { return }
    onShow?(story)
    if story.isYouTubeShort {
      // YouTubeStoryPlayer reports back through youtube(_:storyID:).
    } else if story.mediaType == .video {
      prepareVideo(story)
    }
    prefetchNext()
  }

  private func startTicker() {
    ticker?.cancel()
    ticker = Task { [weak self] in
      var last = Date()
      while !Task.isCancelled {
        try? await Task.sleep(nanoseconds: 50_000_000)
        guard let self, !Task.isCancelled else { return }
        let now = Date()
        self.tick(now.timeIntervalSince(last))
        last = now
      }
    }
  }

  private func prepareVideo(_ story: Story) {
    guard let url = URL(string: story.mediaURL) else {
      mediaState = .failed
      return
    }
    let item = AVPlayerItem(url: url)
    let player = AVPlayer(playerItem: item)
    player.isMuted = isMuted
    avPlayer = player
    let storyID = story.id

    timeObserver = player.addPeriodicTimeObserver(
      forInterval: CMTime(seconds: 0.1, preferredTimescale: 600),
      queue: .main
    ) { [weak self, weak item] time in
      let duration = item?.duration.seconds ?? 0
      MainActor.assumeIsolated {
        self?.videoDidReach(time.seconds, duration: duration, storyID: storyID)
      }
    }
    NotificationCenter.default.publisher(for: AVPlayerItem.didPlayToEndTimeNotification, object: item)
      .receive(on: DispatchQueue.main)
      .sink { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self, self.story?.id == storyID else { return }
          self.next()
        }
      }
      .store(in: &videoObservers)
    item.publisher(for: \.status)
      .receive(on: DispatchQueue.main)
      .sink { [weak self] status in
        guard status == .failed else { return }
        MainActor.assumeIsolated {
          self?.mediaDidFail(storyID: storyID)
        }
      }
      .store(in: &videoObservers)
    applyVideoPlayback()
  }

  private func videoDidReach(_ time: Double, duration: Double, storyID: String) {
    guard storyID == story?.id else { return }
    if time > 0, mediaState == .loading {
      mediaState = .playing
    }
    guard duration.isFinite, duration > 0, time.isFinite else { return }
    progress = min(max(time / duration, 0), 1)
  }

  private func applyVideoPlayback() {
    guard let avPlayer else { return }
    if isStarted, !isPaused {
      avPlayer.play()
    } else {
      avPlayer.pause()
    }
  }

  private func tearDownVideo() {
    if let timeObserver, let avPlayer {
      avPlayer.removeTimeObserver(timeObserver)
    }
    timeObserver = nil
    videoObservers.removeAll()
    avPlayer?.pause()
    avPlayer = nil
  }

  /// Downloads the next photo while this one plays, so it shows at once.
  private func prefetchNext() {
    guard let target = StoryNavigation.next(from: position, in: groups) else { return }
    let upcoming = groups[target.group].stories[target.story]
    guard upcoming.isPhoto, let url = URL(string: upcoming.mediaURL) else { return }
    Task { _ = await StoryImageCache.shared.image(for: url) }
  }
}

extension Story {
  /// A photo story (not a video, not a YouTube Short).
  var isPhoto: Bool { mediaType == .image && !isYouTubeShort }
}

/// Story photos already downloaded in this session, so moving back and forth is instant.
@MainActor
final class StoryImageCache {
  static let shared = StoryImageCache()

  private let cache = NSCache<NSURL, UIImage>()
  private var loading: [URL: Task<UIImage?, Never>] = [:]

  init() {
    cache.countLimit = 16
  }

  func cached(_ url: URL) -> UIImage? {
    cache.object(forKey: url as NSURL)
  }

  func image(for url: URL) async -> UIImage? {
    if let image = cached(url) { return image }
    if let task = loading[url] { return await task.value }
    let task = Task<UIImage?, Never> {
      guard let (data, response) = try? await URLSession.shared.data(from: url) else { return nil }
      if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
        return nil
      }
      return await Self.decode(data)
    }
    loading[url] = task
    let image = await task.value
    loading[url] = nil
    if let image {
      cache.setObject(image, forKey: url as NSURL)
    }
    return image
  }

  /// Decoded away from the main thread, so a big photo doesn't stutter the progress bar.
  private nonisolated static func decode(_ data: Data) async -> UIImage? {
    await Task.detached(priority: .userInitiated) {
      UIImage(data: data)?.preparingForDisplay()
    }.value
  }
}

/// Stories already watched, kept until they expire, so the rings stay gray after the app is
/// closed and the viewer starts each person at their first new story. One list per account.
struct SeenStoriesStore {
  static let keyPrefix = "vinctus.seenStories."

  let defaults: UserDefaults

  func load(userID: String, now: Date = Date()) -> Set<String> {
    Set(liveEntries(userID: userID, now: now).keys)
  }

  func markSeen(_ story: Story, userID: String, now: Date = Date()) {
    var entries = liveEntries(userID: userID, now: now)
    entries[story.id] = story.expiresAt.timeIntervalSince1970
    defaults.set(entries, forKey: Self.keyPrefix + userID)
  }

  /// Entries of stories that still exist; the expired ones are dropped as the list is read.
  private func liveEntries(userID: String, now: Date) -> [String: Double] {
    let stored = defaults.dictionary(forKey: Self.keyPrefix + userID) as? [String: Double] ?? [:]
    return stored.filter { $0.value > now.timeIntervalSince1970 }
  }
}
