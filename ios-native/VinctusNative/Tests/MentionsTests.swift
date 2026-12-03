import XCTest
@testable import VinctusNative

@MainActor
final class MentionsTests: XCTestCase {
  private let nbsp = Mentions.joiner

  func testNamesakesKeepTheirOwnNotificationsAfterEitherMentionIsRemoved() throws {
    let first = Mentions.pick(uid: "one", name: "Rosa", username: nil, among: [])
    for username in [nil, "rosa_dos"] as [String?] {
      let second = Mentions.pick(uid: "two", name: "Rosa", username: username, among: [first])
      let picks = try JSONDecoder().decode([Mentions.Pick].self, from: JSONEncoder().encode([first, second]))
      let a = Mentions.token(for: first.name), b = Mentions.token(for: second.name)
      XCTAssertNotEqual(a, b)
      XCTAssertEqual(Mentions.mentionedUIDs(in: a + " y " + b, picks: picks, authorUID: nil), ["one", "two"])
      XCTAssertEqual(Mentions.mentionedUIDs(in: a, picks: picks, authorUID: nil), ["one"])
      XCTAssertEqual(Mentions.mentionedUIDs(in: b, picks: picks, authorUID: nil), ["two"])
      XCTAssertEqual(Mentions.pick(uid: "two", name: "Rosa", username: username, among: picks), second)
    }
  }

  func testEditedMentionMustStillBeAWholeName() {
    let bruno = Mentions.Pick(uid: "bruno", name: "Bruno")
    XCTAssertEqual(Mentions.mentionedUIDs(in: "@Brunotti", picks: [bruno], authorUID: nil), [])
    XCTAssertEqual(Mentions.mentionedUIDs(in: "mail@Bruno", picks: [bruno], authorUID: nil), [])
    XCTAssertEqual(Mentions.mentionedUIDs(in: "Gracias, @Bruno!", picks: [bruno], authorUID: nil), ["bruno"])
  }

  func testFindsTheMentionBeingTypedAtTheEnd() {
    XCTAssertEqual(Mentions.trailingQuery(in: "Hola @an"), "an")
    XCTAssertEqual(Mentions.trailingQuery(in: "@"), "")
    XCTAssertEqual(Mentions.trailingQuery(in: "(@be"), "be")
    XCTAssertNil(Mentions.trailingQuery(in: "correo@ejemplo"))
    XCTAssertNil(Mentions.trailingQuery(in: "Hola @ana y más"))
    // Right after a picked name, the list doesn't open again.
    XCTAssertNil(Mentions.trailingQuery(in: "@Ana\(nbsp)María "))
  }

  func testWritesThePickedNameAsOnePiece() {
    XCTAssertEqual(Mentions.insert("Ana  María", into: "Gracias @an"), "Gracias @Ana\(nbsp)María ")
    XCTAssertEqual(Mentions.insert("Ana", into: "Sin arroba"), "Sin arroba")
  }

  func testKeepsOnlyThePeopleStillMentioned() {
    let picks = [
      Mentions.Pick(uid: "ana", name: "Ana María"),
      Mentions.Pick(uid: "ana", name: "Ana María"),
      Mentions.Pick(uid: "beto", name: "Beto"),
      Mentions.Pick(uid: "me", name: "Yo"),
    ]
    let text = "\(Mentions.token(for: "Ana María")) y \(Mentions.token(for: "Yo"))"
    XCTAssertEqual(Mentions.mentionedUIDs(in: text, picks: picks, authorUID: "me"), ["ana"])

    let many = (0..<12).map { Mentions.Pick(uid: "u\($0)", name: "P\($0)") }
    let all = many.map { Mentions.token(for: $0.name) }.joined(separator: " ")
    XCTAssertEqual(Mentions.mentionedUIDs(in: all, picks: many, authorUID: nil).count, Mentions.maxCount)
  }

  func testFindsMentionsToHighlightButNotEmailAddresses() {
    let text = "Hola @Ana\(nbsp)María, ¿vienes? ana@mail.com @Beto"
    let found = Mentions.ranges(in: text).map { String(text[$0]) }
    XCTAssertEqual(found, ["@Ana\(nbsp)María", "@Beto"])
    XCTAssertEqual(String(Mentions.attributed(text).characters), text)
  }

  func testSuggestionsSearchThePeopleAndRememberThePick() async {
    let repo = FakeDiscoverRepo()
    repo.searchResultsByQuery["an"] = [
      DiscoverUser(uid: "ana", displayName: "Ana María", photoURL: nil, accountVisibility: .public)
    ]
    let model = MentionSuggestionsModel(repo: repo)

    model.update(text: "Hola @an", selfUID: "me")
    for _ in 0..<50 where model.results.isEmpty {
      try? await Task.sleep(nanoseconds: 20_000_000)
    }
    XCTAssertEqual(model.results.map(\.uid), ["ana"])
    XCTAssertEqual(repo.recordedSearchQueries, ["an"])

    let text = model.pick(model.results[0], in: "Hola @an")
    XCTAssertEqual(text, "Hola @Ana\(nbsp)María ")
    XCTAssertTrue(model.results.isEmpty)
    XCTAssertEqual(model.mentions(in: text, authorUID: "me"), ["ana"])
    XCTAssertEqual(model.mentions(in: "Hola ", authorUID: "me"), [], "Deleting the name forgets it")

    model.reset()
    XCTAssertTrue(model.picks.isEmpty)
  }
}
