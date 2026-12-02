import FirebaseAuth
import FirebaseFirestore
import XCTest
@testable import VinctusNative

/// The iPhone's push token against the emulators and the real rules (`push_tokens/{token}`):
/// saved for whoever is signed in, taken over by the next account on the same iPhone, deleted
/// by its owner. Turning alerts on also turns them on for the account, like the web.
final class PushIntegrationTests: EmulatorTestCase {
  private func tokenData(_ token: String) async throws -> [String: Any]? {
    try await Firestore.firestore().collection(FirestoreCollections.pushTokens).document(token)
      .getDocument().data()
  }

  func testTheIPhoneSavesItsTokenForWhoeverIsSignedIn() async throws {
    let repo = FirebasePushTokenRepo()
    let token = "ios-\(UUID().uuidString)"

    let ana = try await makeUser("Ana")
    try await repo.save(token: token, uid: ana.uid)
    let saved = try await tokenData(token)
    XCTAssertEqual(saved?["uid"] as? String, ana.uid)
    XCTAssertEqual(saved?["platform"] as? String, "ios")
    XCTAssertEqual(saved?["token"] as? String, token)
    XCTAssertNotNil(saved?["updatedAt"] as? Timestamp)

    // Ana signs out without letting it go, and Bruno signs in on the same iPhone.
    let bruno = try await makeUser("Bruno")
    try await repo.save(token: token, uid: bruno.uid)
    let taken = try await tokenData(token)
    XCTAssertEqual(taken?["uid"] as? String, bruno.uid)

    let deleted = await repo.delete(token: token)
    XCTAssertTrue(deleted)
    // Gone: reading it finds nothing (or the rules refuse a document that isn't there).
    let afterDelete = (try? await tokenData(token)) ?? nil
    XCTAssertNil(afterDelete)
  }

  func testNobodyCanSaveATokenForSomeoneElse() async throws {
    let ana = try await makeUser("Ana")
    _ = try await makeUser("Bruno")
    do {
      try await FirebasePushTokenRepo().save(token: "ios-\(UUID().uuidString)", uid: ana.uid)
      XCTFail("Bruno saved a token for Ana")
    } catch {
      // Rejected by the rules, as expected.
    }
  }

  func testTurningAlertsOnHereTurnsThemOnForTheAccount() async throws {
    let ana = try await makeUser("Ana")
    let user = Firestore.firestore().collection(FirestoreCollections.users).document(ana.uid)
    try await user.updateData(["settings.notifications.pushEnabled": false])

    await FirebasePushTokenRepo().turnOnAccountAlerts(uid: ana.uid)

    let data = try await user.getDocument().data()
    let notifications = (data?["settings"] as? [String: Any])?["notifications"] as? [String: Any]
    XCTAssertEqual(notifications?["pushEnabled"] as? Bool, true)
    XCTAssertEqual(notifications?["mentionsOnly"] as? Bool, false, "the other choices stay as they were")
  }
}
