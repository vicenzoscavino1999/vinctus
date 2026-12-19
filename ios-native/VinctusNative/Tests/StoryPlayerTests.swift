import XCTest
@testable import VinctusNative

/// The story viewer: moving between stories and people, the progress bar, pausing, YouTube Shorts
/// and what is remembered as seen.
@MainActor
final class StoryPlayerTests: XCTestCase {
  private let now = Date(timeIntervalSince1970: 1_800_000_000)

  private func story(_ id: String, owner: String, type: StoryMediaType = .image, youtube: String? = nil) -> Story {
    Story(
      id: id, ownerID: owner, ownerName: owner.capitalized, ownerPhotoURL: nil, mediaType: type,
      mediaURL: "https://example.com/\(id).jpg", mediaPath: "", createdAt: now.addingTimeInterval(-3600),
      expiresAt: now.addingTimeInterval(20 * 3600), youtubeVideoID: youtube
    )
  }

  private func group(_ owner: String, _ ids: [String]) -> StoryGroup {
    StoryGroup(ownerID: owner, ownerName: owner.capitalized, ownerPhotoURL: nil, stories: ids.map { story($0, owner: owner) })
  }

  private var groups: [StoryGroup] {
    [group("ana", ["a1", "a2"]), group("empty", []), group("beto", ["b1"])]
  }

  // MARK: Navigation

  func testNextGoesThroughAPersonThenSkipsEmptyGroups() {
    let groups = groups
    XCTAssertEqual(StoryNavigation.next(from: .init(group: 0, story: 0), in: groups), .init(group: 0, story: 1))
    XCTAssertEqual(StoryNavigation.next(from: .init(group: 0, story: 1), in: groups), .init(group: 2, story: 0))
    XCTAssertNil(StoryNavigation.next(from: .init(group: 2, story: 0), in: groups))
  }

  func testPreviousGoesToTheLastStoryOfThePreviousPerson() {
    let groups = groups
    XCTAssertEqual(StoryNavigation.previous(from: .init(group: 2, story: 0), in: groups), .init(group: 0, story: 1))
    XCTAssertEqual(StoryNavigation.previous(from: .init(group: 0, story: 1), in: groups), .init(group: 0, story: 0))
    XCTAssertNil(StoryNavigation.previous(from: .init(group: 0, story: 0), in: groups))
  }

  func testChangingPersonStartsAtTheirFirstNewStory() {
    let groups = [group("ana", ["a1", "a2", "a3"]), group("beto", ["b1"])]
    XCTAssertEqual(
      StoryNavigation.previousGroup(from: .init(group: 1, story: 0), in: groups, seen: ["a1"]),
      .init(group: 0, story: 1)
    )
    XCTAssertEqual(StoryNavigation.startIndex(of: groups[0], seen: ["a1", "a2", "a3"]), 0)
    XCTAssertEqual(StoryNavigation.nextGroup(from: .init(group: 0, story: 2), in: groups), .init(group: 1, story: 0))
    XCTAssertNil(StoryNavigation.nextGroup(from: .init(group: 1, story: 0), in: groups))
  }

  func testOpeningAPersonStartsAtTheFirstStoryNotSeen() {
    let player = StoryPlayer(groups: groups, startGroup: 0, seen: ["a1"])
    XCTAssertEqual(player.story?.id, "a2")
    XCTAssertEqual(StoryPlayer(groups: groups, startGroup: 9).position, .init(group: 2, story: 0))
  }

  // MARK: Photos

  func testAPhotoCountsItsFiveSecondsOnlyOnceOnScreen() {
    let player = StoryPlayer(groups: groups, startGroup: 0)
    player.tick(2)
    XCTAssertEqual(player.progress, 0, "nothing moves while the photo loads")

    player.mediaDidLoad(storyID: "a1")
    player.tick(2.5)
    XCTAssertEqual(player.progress, 0.5, accuracy: 0.001)

    player.tick(2.5)
    XCTAssertEqual(player.story?.id, "a2")
    XCTAssertEqual(player.progress, 0)
    XCTAssertEqual(player.mediaState, .loading)
  }

  func testPausedUntilEveryReasonIsGone() {
    let player = StoryPlayer(groups: groups, startGroup: 0)
    player.mediaDidLoad(storyID: "a1")
    player.setPaused(true, for: .holding)
    player.setPaused(true, for: .overlay)
    player.setPaused(false, for: .holding)
    player.tick(1)
    XCTAssertTrue(player.isPaused)
    XCTAssertEqual(player.progress, 0)

    player.setPaused(false, for: .overlay)
    player.tick(1)
    XCTAssertFalse(player.isPaused)
    XCTAssertEqual(player.progress, 0.2, accuracy: 0.001)
  }

  func testAFailedPhotoWaitsAndIgnoresOtherStories() {
    let player = StoryPlayer(groups: groups, startGroup: 0)
    player.mediaDidLoad(storyID: "b1")
    XCTAssertEqual(player.mediaState, .loading, "a late answer for another story changes nothing")
    player.mediaDidFail(storyID: "a1")
    player.tick(10)
    XCTAssertEqual(player.mediaState, .failed)
    XCTAssertEqual(player.story?.id, "a1")
  }

  func testTheLastStoryClosesTheViewer() {
    let player = StoryPlayer(groups: groups, startGroup: 2)
    player.next()
    XCTAssertTrue(player.isFinished)
  }

  func testPreviousOnTheFirstStoryStartsItOver() {
    let player = StoryPlayer(groups: groups, startGroup: 0)
    player.mediaDidLoad(storyID: "a1")
    player.tick(2)
    player.previous()
    XCTAssertEqual(player.story?.id, "a1")
    XCTAssertEqual(player.progress, 0)
    XCTAssertEqual(player.restartCount, 1)
  }

  func testScreenshotsCanStopTheBarHalfway() {
    let player = StoryPlayer(groups: groups, startGroup: 0)
    player.pauseAt = 0.4
    player.mediaDidLoad(storyID: "a1")
    player.tick(3)
    XCTAssertTrue(player.isPaused)
    XCTAssertEqual(player.story?.id, "a1")
  }

  // MARK: YouTube Shorts

  func testAShortFillsTheBarWithItsOwnTimeAndMovesOnAtTheEnd() {
    let short = story("yt-short-abc", owner: "yt-short-owner-abc", type: .video, youtube: "abc")
    let groups = [StoryGroup(ownerID: short.ownerID, ownerName: "Canal", ownerPhotoURL: nil, stories: [short]), group("beto", ["b1"])]
    let player = StoryPlayer(groups: groups, startGroup: 0)

    player.youtube(.time(current: 15, duration: 60), storyID: short.id)
    XCTAssertEqual(player.mediaState, .playing)
    XCTAssertEqual(player.progress, 0.25, accuracy: 0.001)
    player.tick(10)
    XCTAssertEqual(player.progress, 0.25, accuracy: 0.001, "the photo clock doesn't touch videos")

    player.youtube(.ended, storyID: "other")
    XCTAssertEqual(player.story?.id, short.id)
    player.youtube(.ended, storyID: short.id)
    XCTAssertEqual(player.story?.id, "b1")
  }

  func testYouTubeMessagesAreRead() {
    XCTAssertEqual(YouTubeStoryEvent.parse(["event": "playing"]), .playing)
    XCTAssertEqual(
      YouTubeStoryEvent.parse(["event": "time", "current": NSNumber(value: 4.5), "duration": NSNumber(value: 30)]),
      .time(current: 4.5, duration: 30)
    )
    XCTAssertEqual(YouTubeStoryEvent.parse(["event": "ended"]), .ended)
    XCTAssertEqual(YouTubeStoryEvent.parse(["event": "error"]), .failed)
    XCTAssertNil(YouTubeStoryEvent.parse(["event": "ready"]))
    XCTAssertNil(YouTubeStoryEvent.parse("playing"))
  }

  func testThePlayerPageHasNoYouTubeControlsAndOnlyASafeID() {
    let html = YouTubeStoryPlayer.html(videoID: "dQw4w9WgXcQ\"><script>")
    XCTAssertTrue(html.contains("videoId: 'dQw4w9WgXcQscript'"))
    XCTAssertTrue(html.contains("controls: 0"))
    XCTAssertTrue(html.contains("mute: 0"))
    XCTAssertTrue(YouTubeStoryPlayer.html(videoID: "abc", muted: true).contains("mute: 1"))
    XCTAssertFalse(YouTubeStoryPlayer.html(videoID: "!!!").contains("<script"))
  }

  // MARK: The list changing under the viewer

  func testDeletingTheCurrentStoryMovesOnAndAnEmptyListCloses() {
    let player = StoryPlayer(groups: groups, startGroup: 0)
    player.update(groups: [group("ana", ["a2"]), group("beto", ["b1"])])
    XCTAssertEqual(player.story?.id, "a2")

    player.update(groups: [group("ana", ["a2"]), group("beto", ["b1"]), group("cata", ["c1"])])
    XCTAssertEqual(player.story?.id, "a2", "the same story keeps playing")

    player.update(groups: [group("beto", ["b1"])])
    XCTAssertEqual(player.story?.id, "b1", "a blocked person gives way to the next one")

    player.update(groups: [])
    XCTAssertTrue(player.isFinished)
  }

  // MARK: Seen stories

  func testSeenStoriesAreKeptUntilTheyExpire() throws {
    let defaults = try XCTUnwrap(UserDefaults(suiteName: "StoryPlayerTests"))
    defaults.removePersistentDomain(forName: "StoryPlayerTests")
    let store = SeenStoriesStore(defaults: defaults)

    store.markSeen(story("a1", owner: "ana"), userID: "me", now: now)
    XCTAssertEqual(store.load(userID: "me", now: now), ["a1"])
    XCTAssertTrue(store.load(userID: "other", now: now).isEmpty, "each account has its own list")
    XCTAssertTrue(store.load(userID: "me", now: now.addingTimeInterval(21 * 3600)).isEmpty)
    defaults.removePersistentDomain(forName: "StoryPlayerTests")
  }

  func testTheBarRemembersWhatWasSeenForTheAccount() async throws {
    let defaults = try XCTUnwrap(UserDefaults(suiteName: "StoryPlayerTests.vm"))
    defaults.removePersistentDomain(forName: "StoryPlayerTests.vm")
    let store = SeenStoriesStore(defaults: defaults)
    let seen = story("a1", owner: "ana")
    store.markSeen(Story(
      id: "a0", ownerID: "ana", ownerName: nil, ownerPhotoURL: nil, mediaType: .image, mediaURL: "", mediaPath: "",
      createdAt: Date(), expiresAt: Date().addingTimeInterval(3600)
    ), userID: "me")

    let vm = StoriesViewModel(repo: EmptyStoriesRepo(), seenStore: store)
    vm.reset(userID: "me")
    XCTAssertEqual(vm.seenStoryIDs, ["a0"])

    vm.markSeen(Story(
      id: seen.id, ownerID: "ana", ownerName: nil, ownerPhotoURL: nil, mediaType: .image, mediaURL: "", mediaPath: "",
      createdAt: Date(), expiresAt: Date().addingTimeInterval(3600)
    ))
    XCTAssertEqual(store.load(userID: "me"), ["a0", "a1"])

    vm.reset(userID: nil)
    XCTAssertTrue(vm.seenStoryIDs.isEmpty)
    defaults.removePersistentDomain(forName: "StoryPlayerTests.vm")
  }

  // MARK: Framing

  func testPhotosCloseToTheScreenShapeFillItAndOthersShowWhole() {
    let phone = CGSize(width: 390, height: 760)
    XCTAssertTrue(StoryFraming.fills(imageSize: CGSize(width: 1080, height: 1920), frame: phone))
    XCTAssertFalse(StoryFraming.fills(imageSize: CGSize(width: 1920, height: 1080), frame: phone))
    XCTAssertFalse(StoryFraming.fills(imageSize: CGSize(width: 1000, height: 1000), frame: phone))
    XCTAssertFalse(StoryFraming.fills(imageSize: .zero, frame: phone))
  }

  // MARK: Words

  func testWhatTheViewerSays() {
    let short = story("yt-short-abc", owner: "yt-short-owner-abc", type: .video, youtube: "abc")
    XCTAssertEqual(StoryCopy.subtitle(for: short, now: now), "Short de YouTube")
    XCTAssertEqual(StoryCopy.subtitle(for: story("a1", owner: "ana"), now: now), "Hace 1 h")
    XCTAssertEqual(StoryCopy.relativeTime(now.addingTimeInterval(-30), now: now), "Ahora")
    XCTAssertEqual(StoryCopy.relativeTime(now.addingTimeInterval(-12 * 60), now: now), "Hace 12 min")

    XCTAssertEqual(StoryCopy.timeLeft(until: now.addingTimeInterval(22.5 * 3600), now: now), "Quedan 22 h")
    XCTAssertEqual(StoryCopy.timeLeft(until: now.addingTimeInterval(40 * 60), now: now), "Quedan 40 min")
    XCTAssertEqual(StoryCopy.timeLeft(until: now.addingTimeInterval(-5), now: now), "Desaparece en un momento")

    let person = StoryGroup(ownerID: "u1", ownerName: "Mateo Rojas", ownerPhotoURL: nil, stories: [story("a1", owner: "u1")])
    let channel = StoryGroup(ownerID: short.ownerID, ownerName: "Canal Ciencia", ownerPhotoURL: nil, stories: [short])
    XCTAssertEqual(StoryCopy.circleLabel(for: person), "Mateo")
    XCTAssertEqual(StoryCopy.circleLabel(for: channel), "Canal Ciencia")
    XCTAssertEqual(StoryCopy.title(for: person, isOwn: true), "Tu historia")
    XCTAssertEqual(StoryCopy.title(for: person, isOwn: false), "Mateo Rojas")
    XCTAssertEqual(StoryCopy.youtubeURL(videoID: "abc").absoluteString, "https://www.youtube.com/watch?v=abc")
  }
}

private struct EmptyStoriesRepo: StoriesRepo {
  func fetchStoryGroups() async throws -> [StoryGroup] { [] }
  func publishImageStory(jpegData: Data) async throws {}
  func deleteStory(_ story: Story) async throws {}
}
