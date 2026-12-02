import FirebaseAuth
import FirebaseFirestore
import FirebaseStorage
import SwiftUI
import XCTest
@testable import VinctusNative

final class StoriesIntegrationTests: EmulatorTestCase {
  @MainActor
  func testOnlyDisplayedPhotosCountAsSeen() async throws {
    let owner = try await makeUser("Fotos")
    let repo = FirebaseStoriesRepo()
    try await repo.publishImageStory(jpegData: Self.jpegData())
    let groups = try await repo.fetchStoryGroups()
    let original = try XCTUnwrap(groups.first(where: { $0.ownerID == owner.uid })?.stories.first)
    let missing = Story(id: "missing", ownerID: owner.uid, ownerName: original.ownerName,
      ownerPhotoURL: nil, mediaType: .image, mediaURL: "http://127.0.0.1:9199/missing-photo",
      mediaPath: "", createdAt: Date(), expiresAt: original.expiresAt)
    let group = StoryGroup(ownerID: owner.uid, ownerName: "Fotos", ownerPhotoURL: nil,
      stories: [original, missing])
    let vm = StoriesViewModel(repo: repo)
    let viewer = StoryViewer(groups: [group], start: StoryViewerStart(groupIndex: 0), vm: vm)
      .environmentObject(AuthViewModel(repo: AppRepos.auth()))
      .environmentObject(BlockedUsersStore(repo: FirebaseModerationRepo()))
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let window = UIWindow(windowScene: scene)
    window.rootViewController = UIHostingController(rootView: viewer)
    window.isHidden = false
    defer { window.isHidden = true }
    let deadline = Date().addingTimeInterval(15)
    while !vm.seenStoryIDs.contains(original.id), Date() < deadline {
      try await Task.sleep(nanoseconds: 100_000_000)
    }
    XCTAssertTrue(vm.seenStoryIDs.contains(original.id))
    try await Task.sleep(nanoseconds: 6_500_000_000)
    XCTAssertFalse(vm.seenStoryIDs.contains(missing.id))
  }

  /// Regression: with an `in` query of several owners the read rule touched too many documents
  /// and Firestore rejected the whole query, so people following 4+ users saw no stories at all.
  func testStoriesShowWhenFollowingManyPeople() async throws {
    let repo = FirebaseStoriesRepo()
    let ana = try await makeUser("Ana Historias")
    try await repo.publishImageStory(jpegData: Self.jpegData())

    var others: [TestUser] = []
    for index in 1...4 {
      others.append(try await makeUser("Persona \(index)"))
    }
    _ = try await makeUser("Bruno Seguidor")
    let engagement = FirebaseEngagementRepo()
    for user in others + [ana] {
      _ = try await engagement.follow(targetUID: user.uid, isPrivate: false)
    }

    let groups = try await repo.fetchStoryGroups()
    XCTAssertTrue(
      groups.contains(where: { $0.ownerID == ana.uid }),
      "A follower of 5 people must still see the story of one of them"
    )
  }

  func testPublishStoryVisibleToFollowerHiddenAfterBlockAndDeletedByOwner() async throws {
    let ana = try await makeUser("Ana")
    let repo = FirebaseStoriesRepo()

    try await repo.publishImageStory(jpegData: Self.jpegData())
    let anaGroups = try await repo.fetchStoryGroups()
    let anaGroup = try XCTUnwrap(anaGroups.first(where: { $0.ownerID == ana.uid }))
    let published = try XCTUnwrap(anaGroup.stories.first)
    XCTAssertTrue(published.mediaPath.hasPrefix("stories/\(ana.uid)/\(published.id)/original/"))

    let ownerMeta = try await Storage.storage().reference(withPath: published.mediaPath).getMetadata()
    XCTAssertGreaterThan(ownerMeta.size, 0)

    _ = try await makeUser("Bruno")
    let beforeFollow = try await repo.fetchStoryGroups()
    XCTAssertFalse(beforeFollow.contains(where: { $0.ownerID == ana.uid }))

    do {
      _ = try await Firestore.firestore().collection("stories").document(published.id)
        .getDocument(source: .server)
      XCTFail("Non-follower must not read a friends-only story document")
    } catch {
      // Expected permission denied.
    }

    _ = try await FirebaseEngagementRepo().follow(targetUID: ana.uid, isPrivate: false)
    let followerGroups = try await repo.fetchStoryGroups()
    XCTAssertTrue(followerGroups.contains(where: { $0.ownerID == ana.uid }))
    let followerMeta = try await Storage.storage().reference(withPath: published.mediaPath).getMetadata()
    XCTAssertGreaterThan(followerMeta.size, 0)

    try await FirebaseModerationRepo().report(
      .story(storyID: published.id, ownerID: ana.uid),
      reason: .abuse,
      details: "Prueba de reporte"
    )

    try await FirebaseModerationRepo().blockUser(ana.uid)
    let afterBlockGroups = try await repo.fetchStoryGroups()
    XCTAssertFalse(afterBlockGroups.contains(where: { $0.ownerID == ana.uid }))

    do {
      _ = try await Firestore.firestore().collection("stories").document(published.id)
        .getDocument(source: .server)
      XCTFail("Blocked viewer must not read the blocked user's story")
    } catch {
      // Expected permission denied.
    }

    do {
      _ = try await Storage.storage().reference(withPath: published.mediaPath).getMetadata()
      XCTFail("Blocked viewer must not read the blocked user's story media")
    } catch {
      // Expected permission denied.
    }

    try await signIn(ana)
    try await repo.deleteStory(published)
    let afterDeleteGroups = try await repo.fetchStoryGroups()
    XCTAssertFalse(afterDeleteGroups.contains(where: { $0.ownerID == ana.uid }))

    do {
      _ = try await Storage.storage().reference(withPath: published.mediaPath).getMetadata()
      XCTFail("Deleted story media should be removed from Storage")
    } catch {
      // Expected object-not-found.
    }
  }
}
