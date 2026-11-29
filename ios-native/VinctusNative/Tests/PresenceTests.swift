import FirebaseFirestore
import XCTest
@testable import VinctusNative

/// Records what the heartbeat writes; answers `fetchOwnChoices` with `choices`.
final class FakePresenceRepo: PresenceRepo {
  struct Write: Equatable {
    let showOnline: Bool
    let showLastActive: Bool
    let active: Bool
  }

  var choices: (showOnline: Bool, showLastActive: Bool)? = (true, true)
  private(set) var writes: [Write] = []
  var onWrite: ((Write) -> Void)?

  func observePresence(uid: String, onChange: @escaping (PresenceState?) -> Void) -> ChatSubscription {
    ChatSubscription {}
  }

  func fetchOwnChoices() async -> (showOnline: Bool, showLastActive: Bool)? { choices }

  func writePresence(showOnline: Bool, showLastActive: Bool, active: Bool) async {
    let write = Write(showOnline: showOnline, showLastActive: showLastActive, active: active)
    writes.append(write)
    onWrite?(write)
  }
}

@MainActor
final class PresenceTests: XCTestCase {
  private let now = Date(timeIntervalSince1970: 1_800_000_000)

  private func state(minutesAgo: Double?, online: Bool = true, lastActive: Bool = true) -> PresenceState {
    PresenceState(
      lastActiveAt: minutesAgo.map { now.addingTimeInterval(-$0 * 60) },
      showOnline: online,
      showLastActive: lastActive
    )
  }

  func testRecentHeartbeatReadsAsOnline() {
    let label = state(minutesAgo: 1).label(now: now)
    XCTAssertEqual(label?.text, "En línea")
    XCTAssertEqual(label?.isOnline, true)
  }

  func testOlderHeartbeatReadsAsLastActive() {
    XCTAssertEqual(state(minutesAgo: 5).label(now: now)?.text, "Activo hace 5 min")
    XCTAssertEqual(state(minutesAgo: 5).label(now: now)?.isOnline, false)
    XCTAssertEqual(state(minutesAgo: 150).label(now: now)?.text, "Activo hace 2 h")
    XCTAssertEqual(state(minutesAgo: 60 * 30).label(now: now)?.text, "Activo ayer")
    XCTAssertEqual(state(minutesAgo: 60 * 24 * 3).label(now: now)?.text, "Activo hace 3 días")
    XCTAssertTrue(state(minutesAgo: 60 * 24 * 10).label(now: now)?.text.hasPrefix("Activo el ") == true)
  }

  func testEachChoiceHidesOnlyItsOwnPart() {
    // Sharing only "última vez": a fresh heartbeat shows the time, not "En línea".
    XCTAssertEqual(state(minutesAgo: 1, online: false).label(now: now)?.text, "Activo hace 1 min")
    // Sharing only "en línea": shown while online, nothing afterwards.
    XCTAssertEqual(state(minutesAgo: 1, lastActive: false).label(now: now)?.text, "En línea")
    XCTAssertNil(state(minutesAgo: 10, lastActive: false).label(now: now))
    XCTAssertNil(state(minutesAgo: 1, online: false, lastActive: false).label(now: now))
    XCTAssertNil(state(minutesAgo: nil).label(now: now))
  }

  func testReadsTheFirestoreDocument() {
    let date = now.addingTimeInterval(-30)
    let parsed = PresenceState(data: [
      "lastActiveAt": Timestamp(date: date),
      "showOnline": true,
      "showLastActive": "yes",
    ])
    XCTAssertEqual(parsed?.lastActiveAt, date)
    XCTAssertEqual(parsed?.showOnline, true)
    XCTAssertEqual(parsed?.showLastActive, false, "Only a real true counts as shared")
    XCTAssertNil(PresenceState(data: nil))
    XCTAssertNil(PresenceState(data: ["lastActiveAt": NSNull()])?.lastActiveAt)
  }

  func testHeartbeatSaysActiveAndLeavesNoTimeWhenOnlyOnlineIsShared() async {
    let repo = FakePresenceRepo()
    repo.choices = (true, false)
    let heartbeat = PresenceHeartbeat(repo: repo)

    let active = expectation(description: "active")
    repo.onWrite = { if $0.active { active.fulfill() } }
    heartbeat.resume(for: "u1")
    await fulfillment(of: [active], timeout: 1.0)

    let away = expectation(description: "away")
    repo.onWrite = { if !$0.active { away.fulfill() } }
    heartbeat.pause()
    await fulfillment(of: [away], timeout: 1.0)

    XCTAssertEqual(repo.writes, [
      .init(showOnline: true, showLastActive: false, active: true),
      .init(showOnline: true, showLastActive: false, active: false),
    ])
  }

  func testHeartbeatKeepsTheLastTimeWhenLastActiveIsShared() async {
    let repo = FakePresenceRepo()
    let heartbeat = PresenceHeartbeat(repo: repo)

    let active = expectation(description: "active")
    repo.onWrite = { _ in active.fulfill() }
    heartbeat.resume(for: "u1")
    await fulfillment(of: [active], timeout: 1.0)

    repo.onWrite = { _ in XCTFail("Going to the background keeps the last time") }
    heartbeat.pause()
    await Task.yield()
    XCTAssertEqual(repo.writes.count, 1)
  }

  func testChangingAChoiceInSettingsRewritesPresenceAtOnce() async {
    let repo = FakePresenceRepo()
    let heartbeat = PresenceHeartbeat(repo: repo)

    let written = expectation(description: "rewritten")
    repo.onWrite = { if !$0.showOnline { written.fulfill() } }
    NotificationCenter.default.post(
      name: .presenceChoicesChanged,
      object: nil,
      userInfo: ["showOnline": false, "showLastActive": true]
    )
    await fulfillment(of: [written], timeout: 1.0)
    XCTAssertEqual(repo.writes.last, .init(showOnline: false, showLastActive: true, active: true))
    withExtendedLifetime(heartbeat) {}
  }
}
