import UserNotifications
import XCTest
@testable import VinctusNative

/// Push alerts on the iPhone: where a tapped alert leads, when it shows with the app open, and
/// when the saved token is kept, saved again or let go. The links are the server's
/// (functions/src/push.ts).
final class PushTests: XCTestCase {
  private let now = Date(timeIntervalSince1970: 1_800_000_000)

  func testATappedAlertOpensItsChatPostOrProfile() {
    XCTAssertEqual(PushDestination(link: "/messages?conversation=grp_g1"), .conversation("grp_g1"))
    XCTAssertEqual(PushDestination(link: "/messages?conversation=dm_ana_beto"), .conversation("dm_ana_beto"))
    XCTAssertEqual(PushDestination(link: "/post/p1"), .post("p1"))
    XCTAssertEqual(PushDestination(link: "/post/p1?comment=c1"), .post("p1", commentID: "c1"))
    XCTAssertEqual(PushDestination(link: "/user/beto"), .profile("beto"))
  }

  func testOnlyPathsInsideTheAppOpenAnything() {
    XCTAssertNil(PushDestination(link: nil))
    XCTAssertNil(PushDestination(link: ""))
    XCTAssertNil(PushDestination(link: "https://example.com/post/p1"))
    XCTAssertNil(PushDestination(link: "//example.com/post/p1"))
    XCTAssertNil(PushDestination(link: "/messages"))
    XCTAssertNil(PushDestination(link: "/messages?conversation="))
    XCTAssertNil(PushDestination(link: "/post"))
    XCTAssertNil(PushDestination(link: "/post/p1/extra"))
    XCTAssertNil(PushDestination(link: "/settings"))
  }

  func testWithTheAppOpenAlertsShowExceptForTheChatYouAreReading() {
    let shown: UNNotificationPresentationOptions = [.banner, .list, .sound]
    XCTAssertEqual(PushRouter.presentation(for: .conversation("grp_g1"), visibleConversationID: "grp_g1"), [])
    XCTAssertEqual(PushRouter.presentation(for: .conversation("grp_g1"), visibleConversationID: "dm_a_b"), shown)
    XCTAssertEqual(PushRouter.presentation(for: .conversation("grp_g1"), visibleConversationID: nil), shown)
    XCTAssertEqual(PushRouter.presentation(for: .post("p1"), visibleConversationID: "grp_g1"), shown)
    XCTAssertEqual(PushRouter.presentation(for: nil, visibleConversationID: nil), shown)
  }

  @MainActor
  func testTappingAnAlertLeavesItsDestinationForTheScreens() {
    let router = PushRouter()
    router.open(link: "/post/p1")
    XCTAssertEqual(router.pending, .post("p1"))
    router.open(link: "https://example.com")
    XCTAssertEqual(router.pending, .post("p1"), "a link outside the app changes nothing")
  }

  func testTheTokenIsSavedAgainAboutOnceADayAndLetGoWhenItShouldNot() {
    let record = PushDeviceRecord(uid: "ana", token: "t1", savedAt: now)
    XCTAssertEqual(PushDeviceRecord.refresh(record: nil, uid: "ana", authorized: true, now: now), .keep)
    XCTAssertEqual(PushDeviceRecord.refresh(record: record, uid: "ana", authorized: true, now: now.addingTimeInterval(3600)), .keep)
    XCTAssertEqual(
      PushDeviceRecord.refresh(record: record, uid: "ana", authorized: true, now: now.addingTimeInterval(25 * 3600)),
      .resave
    )
    XCTAssertEqual(PushDeviceRecord.refresh(record: record, uid: "beto", authorized: true, now: now), .release,
                   "another account signed in on this iPhone")
    XCTAssertEqual(PushDeviceRecord.refresh(record: record, uid: "ana", authorized: false, now: now), .release,
                   "alerts blocked in iPhone Settings")
  }

  func testTheSavedDeviceSurvivesARestart() throws {
    let suite = "PushTests-\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }

    XCTAssertNil(PushDeviceRecord.load(from: defaults))
    let record = PushDeviceRecord(uid: "ana", token: "t1", savedAt: now)
    record.save(to: defaults)
    XCTAssertEqual(PushDeviceRecord.load(from: defaults), record)
    PushDeviceRecord.clear(from: defaults)
    XCTAssertNil(PushDeviceRecord.load(from: defaults))
  }

  func testOnlyTokensThatCanBeADocumentIDAreUsed() {
    XCTAssertTrue(PushDeviceRecord.isUsable("fcm:APA91b-token_123"))
    XCTAssertFalse(PushDeviceRecord.isUsable(""))
    XCTAssertFalse(PushDeviceRecord.isUsable("a/b"))
    XCTAssertFalse(PushDeviceRecord.isUsable(String(repeating: "x", count: 1001)))
  }

  func testAlertsCountAsAllowedOnlyWhenIOSAllowsThem() {
    XCTAssertTrue(PushRegistrar.allowsAlerts(.authorized))
    XCTAssertTrue(PushRegistrar.allowsAlerts(.provisional))
    XCTAssertFalse(PushRegistrar.allowsAlerts(.denied))
    XCTAssertFalse(PushRegistrar.allowsAlerts(.notDetermined))
  }
}
