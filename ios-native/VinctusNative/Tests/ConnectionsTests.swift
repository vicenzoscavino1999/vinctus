import XCTest
@testable import VinctusNative

final class ConnectionsDraftTests: XCTestCase {
  private func validCollaboration() -> CollaborationDraft {
    var draft = CollaborationDraft()
    draft.title = "  Cuarteto de jazz  "
    draft.context = "Tocamos los viernes"
    draft.seekingRole = "Bajista"
    return draft
  }

  func testACollaborationDraftIsTrimmed() throws {
    let valid = try XCTUnwrap(validCollaboration().validated())
    XCTAssertEqual(valid.title, "Cuarteto de jazz")
  }

  func testACollaborationNeedsTitleContextAndRole() {
    var draft = validCollaboration()
    draft.seekingRole = "   "
    XCTAssertNil(draft.validated())
  }

  func testCollaborationLimitsMatchTheRules() {
    var draft = validCollaboration()
    draft.title = String(repeating: "a", count: CollaborationDraft.titleLimit + 1)
    XCTAssertNil(draft.validated())

    draft = validCollaboration()
    draft.seekingRole = String(repeating: "a", count: CollaborationDraft.seekingRoleLimit + 1)
    XCTAssertNil(draft.validated())

    draft = validCollaboration()
    draft.tagsText = "a,b,c,d,e,f,g"
    XCTAssertNil(draft.validated(), "isValidTagArray allows at most 6 tags")
  }

  func testTagsAreTrimmedAndDeduplicated() {
    var draft = validCollaboration()
    draft.tagsText = " jazz, Jazz ,, bajo "
    XCTAssertEqual(draft.tags, ["jazz", "bajo"])
  }

  func testAnEncounterMustBeInTheFuture() {
    var draft = EncounterDraft()
    draft.title = "Noche de estrellas"
    draft.startAt = Date().addingTimeInterval(-60)
    XCTAssertNil(draft.validated())

    draft.startAt = Date().addingTimeInterval(3600)
    XCTAssertNotNil(draft.validated())
  }

  func testEncounterCapacityIsOptionalButPositive() {
    var draft = EncounterDraft()
    draft.title = "Taller"
    XCTAssertNil(draft.capacity)
    XCTAssertNotNil(draft.validated())

    draft.capacityText = "0"
    XCTAssertNil(draft.validated())
    draft.capacityText = "abc"
    XCTAssertNil(draft.validated())
    draft.capacityText = "25"
    XCTAssertEqual(draft.validated()?.capacity, 25)
  }
}

/// The documents the app writes must have exactly the keys `firestore.rules` allows.
final class ConnectionsPayloadTests: XCTestCase {
  private let author = ConnectionsAuthor(uid: "me", displayName: "Lucía", photoURL: nil)

  func testCollaborationKeysMatchIsValidCollaborationCreate() throws {
    var draft = CollaborationDraft()
    draft.title = "Proyecto"
    draft.context = "Contexto"
    draft.seekingRole = "Rol"
    let payload = FirebaseConnectionsRepo.collaborationPayload(try XCTUnwrap(draft.validated()), author: author)

    XCTAssertEqual(Set(payload.keys), [
      "title", "context", "seekingRole", "mode", "location", "level", "topic", "tags",
      "authorId", "authorSnapshot", "status", "createdAt", "updatedAt",
    ])
    XCTAssertEqual(payload["status"] as? String, "open")
    XCTAssertTrue(payload["location"] is NSNull, "An empty location is written as null")
    let snapshot = try XCTUnwrap(payload["authorSnapshot"] as? [String: Any])
    XCTAssertEqual(Set(snapshot.keys), ["displayName", "photoURL"])
  }

  func testRequestKeysMatchIsValidCollaborationRequestCreate() {
    let collaboration = FakeConnectionsRepo.collaboration(id: "c1", authorID: "u2")
    let payload = FirebaseConnectionsRepo.requestPayload(to: collaboration, from: author, message: "  ")

    XCTAssertEqual(Set(payload.keys), [
      "collaborationId", "collaborationTitle", "fromUid", "toUid", "status", "message",
      "fromUserName", "fromUserPhoto", "createdAt", "updatedAt",
    ])
    XCTAssertEqual(payload["toUid"] as? String, "u2")
    XCTAssertTrue(payload["message"] is NSNull, "A blank message is written as null")
  }

  func testEncounterKeysMatchIsValidEventCreate() throws {
    var draft = EncounterDraft()
    draft.title = "Encuentro"
    draft.capacityText = "10"
    let payload = FirebaseConnectionsRepo.encounterPayload(try XCTUnwrap(draft.validated()), ownerID: "me")

    XCTAssertEqual(Set(payload.keys), [
      "title", "description", "startAt", "endAt", "city", "venue",
      "capacity", "visibility", "createdBy", "coverUrl", "createdAt", "updatedAt",
    ])
    XCTAssertEqual(payload["visibility"] as? String, "public")
    XCTAssertEqual(payload["capacity"] as? Int, 10)
  }

  func testClosedCollaborationsAreHidden() {
    XCTAssertNil(FirebaseConnectionsRepo.collaboration(id: "c1", data: ["status": "closed", "title": "x"]))
    XCTAssertNotNil(FirebaseConnectionsRepo.collaboration(id: "c1", data: ["status": "open", "title": "x"]))
  }
}

@MainActor
final class ConnectionsViewModelTests: XCTestCase {
  func testRelationBadges() {
    let own = FakeConnectionsRepo.collaboration(id: "c1", authorID: "me")
    let requested = FakeConnectionsRepo.collaboration(id: "c2", authorID: "u2")
    let other = FakeConnectionsRepo.collaboration(id: "c3", authorID: "u3")

    XCTAssertEqual(CollaborationRelation.of(own, uid: "me", requestedIDs: ["c2"]), .own)
    XCTAssertEqual(CollaborationRelation.of(requested, uid: "me", requestedIDs: ["c2"]), .requested)
    XCTAssertEqual(CollaborationRelation.of(other, uid: "me", requestedIDs: ["c2"]), .available)
    XCTAssertEqual(CollaborationRelation.own.badge, "Tu proyecto")
    XCTAssertEqual(CollaborationRelation.requested.badge, "Solicitud enviada")
  }

  func testLoadShowsCollaborationsEncountersAndRequests() async {
    let repo = FakeConnectionsRepo()
    repo.collaborations = [FakeConnectionsRepo.collaboration(id: "c1", authorID: "u2")]
    repo.encounters = [FakeConnectionsRepo.encounter(id: "e1")]
    repo.requestedIDs = ["c1"]
    let vm = ConnectionsViewModel(repo: repo)

    await vm.load(uid: "me")

    XCTAssertEqual(vm.collaborations.map(\.id), ["c1"])
    XCTAssertEqual(vm.encounters.map(\.id), ["e1"])
    XCTAssertEqual(vm.relation(of: vm.collaborations[0], uid: "me"), .requested)
  }

  func testAFailedLoadShowsAnError() async {
    let repo = FakeConnectionsRepo()
    repo.failsToList = true
    let vm = ConnectionsViewModel(repo: repo)

    await vm.load(uid: "me")

    XCTAssertNotNil(vm.collaborationsError)
    XCTAssertNotNil(vm.encountersError)
  }

  func testPublishingACollaboration() async {
    let repo = FakeConnectionsRepo()
    let vm = ConnectionsViewModel(repo: repo)
    var draft = CollaborationDraft()
    draft.title = "Podcast"
    draft.context = "Divulgación"
    draft.seekingRole = "Editor"

    let published = await vm.publish(draft, uid: "me")

    XCTAssertTrue(published)
    XCTAssertEqual(repo.createdCollaborations.count, 1)
    XCTAssertEqual(vm.collaborations.first?.title, "Podcast")
    XCTAssertEqual(vm.notice, "Proyecto publicado.")
    XCTAssertFalse(vm.isSubmitting)
  }

  func testAnInvalidDraftIsNotSent() async {
    let repo = FakeConnectionsRepo()
    let vm = ConnectionsViewModel(repo: repo)

    let published = await vm.publish(CollaborationDraft(), uid: "me")

    XCTAssertFalse(published)
    XCTAssertTrue(repo.createdCollaborations.isEmpty)
  }

  func testSendingARequestMarksTheCollaboration() async {
    let repo = FakeConnectionsRepo()
    let collaboration = FakeConnectionsRepo.collaboration(id: "c1", authorID: "u2")
    repo.collaborations = [collaboration]
    let vm = ConnectionsViewModel(repo: repo)
    await vm.load(uid: "me")

    let sent = await vm.sendRequest(to: collaboration, message: "Hola", uid: "me")

    XCTAssertTrue(sent)
    XCTAssertEqual(repo.sentRequests.first?.collaborationID, "c1")
    XCTAssertEqual(vm.relation(of: collaboration, uid: "me"), .requested)
  }

  func testADuplicateRequestStillMarksTheCollaboration() async {
    let repo = FakeConnectionsRepo()
    repo.duplicateRequestError = .requestAlreadySent
    let collaboration = FakeConnectionsRepo.collaboration(id: "c1", authorID: "u2")
    let vm = ConnectionsViewModel(repo: repo)

    let sent = await vm.sendRequest(to: collaboration, message: "", uid: "me")

    XCTAssertFalse(sent)
    XCTAssertEqual(vm.relation(of: collaboration, uid: "me"), .requested)
  }

  func testTheAuthorCannotRequestTheirOwnProject() async {
    let repo = FakeConnectionsRepo()
    let own = FakeConnectionsRepo.collaboration(id: "c1", authorID: "me")
    let vm = ConnectionsViewModel(repo: repo)

    let sent = await vm.sendRequest(to: own, message: "", uid: "me")

    XCTAssertFalse(sent)
    XCTAssertTrue(repo.sentRequests.isEmpty)
  }

  func testDeletingOwnCollaboration() async {
    let repo = FakeConnectionsRepo()
    let own = FakeConnectionsRepo.collaboration(id: "c1", authorID: "me")
    repo.collaborations = [own]
    let vm = ConnectionsViewModel(repo: repo)
    await vm.load(uid: "me")

    let deleted = await vm.delete(own, uid: "me")

    XCTAssertTrue(deleted)
    XCTAssertEqual(repo.deletedCollaborations, ["c1"])
    XCTAssertTrue(vm.collaborations.isEmpty)
  }

  func testPublishingAnEncounter() async {
    let repo = FakeConnectionsRepo()
    let vm = ConnectionsViewModel(repo: repo)
    var draft = EncounterDraft()
    draft.title = "Noche de estrellas"

    let published = await vm.publish(draft, uid: "me")

    XCTAssertTrue(published)
    XCTAssertEqual(repo.createdEncounters.count, 1)
  }
}

@MainActor
final class EncounterDetailViewModelTests: XCTestCase {
  func testJoinAndLeave() async {
    let repo = FakeConnectionsRepo()
    let vm = EncounterDetailViewModel(encounter: FakeConnectionsRepo.encounter(id: "e1", attendees: 3), repo: repo)
    await vm.load(uid: "me")
    XCTAssertFalse(vm.isAttending)

    await vm.toggleAttendance(uid: "me")
    XCTAssertTrue(vm.isAttending)
    XCTAssertEqual(vm.attendeesCount, 4)

    await vm.toggleAttendance(uid: "me")
    XCTAssertFalse(vm.isAttending)
    XCTAssertEqual(vm.attendeesCount, 3)
    XCTAssertEqual(repo.joinCalls, 1)
    XCTAssertEqual(repo.leaveCalls, 1)
  }

  func testDisplayedFullEncounterCanReserveAReleasedSeat() async {
    let repo = FakeConnectionsRepo()
    let vm = EncounterDetailViewModel(encounter: FakeConnectionsRepo.encounter(id: "e1", capacity: 2, attendees: 2), repo: repo)

    await vm.toggleAttendance(uid: "me")

    XCTAssertTrue(vm.isAttending)
    XCTAssertEqual(vm.attendeesCount, 2)
    XCTAssertEqual(repo.joinCalls, 1)
    XCTAssertNil(vm.errorMessage)
  }

  func testOnlyTheCreatorOwnsTheEncounter() {
    let vm = EncounterDetailViewModel(encounter: FakeConnectionsRepo.encounter(id: "e1", createdBy: "me"), repo: FakeConnectionsRepo())
    XCTAssertTrue(vm.isOwner(uid: "me"))
    XCTAssertFalse(vm.isOwner(uid: "u9"))
  }
}

final class ConnectionsFormatTests: XCTestCase {
  func testRelativeAge() {
    let now = Date()
    XCTAssertEqual(ConnectionsFormat.relativeAge(now, now: now), "Ahora")
    XCTAssertEqual(ConnectionsFormat.relativeAge(now.addingTimeInterval(-5 * 60), now: now), "Hace 5 min")
    XCTAssertEqual(ConnectionsFormat.relativeAge(now.addingTimeInterval(-3 * 3600), now: now), "Hace 3 h")
    XCTAssertEqual(ConnectionsFormat.relativeAge(now.addingTimeInterval(-6 * 86_400), now: now), "Hace 6 d")
  }

  func testOlderDatesShowTheDay() {
    let calendar = Calendar(identifier: .gregorian)
    let now = calendar.date(from: DateComponents(year: 2026, month: 11, day: 29, hour: 12))!
    let february = calendar.date(from: DateComponents(year: 2026, month: 2, day: 14, hour: 12))!
    let lastYear = calendar.date(from: DateComponents(year: 2025, month: 12, day: 3, hour: 12))!
    XCTAssertEqual(ConnectionsFormat.relativeAge(february, now: now), "14 feb")
    XCTAssertEqual(ConnectionsFormat.relativeAge(lastYear, now: now), "3 dic 2025")
  }

  func testFullDateCapitalizesOnlyTheFirstWord() {
    let calendar = Calendar(identifier: .gregorian)
    let date = calendar.date(from: DateComponents(year: 2026, month: 11, day: 28, hour: 19, minute: 30))!
    XCTAssertEqual(ConnectionsFormat.fullDate(date), "Sábado 28 de noviembre, 19:30")
  }

  func testPlaceJoinsCityAndVenue() {
    XCTAssertEqual(ConnectionsFormat.place(city: "Lima", venue: "Barranco"), "Lima, Barranco")
    XCTAssertEqual(ConnectionsFormat.place(city: nil, venue: "Barranco"), "Barranco")
    XCTAssertNil(ConnectionsFormat.place(city: nil, venue: nil))
  }

  private func collaboration(tags: [String], location: String?) -> Collaboration {
    Collaboration(
      id: "c", title: "Cuarteto", context: "Música", seekingRole: "Bajista", mode: .presencial,
      location: location, level: .experto, topic: nil, tags: tags, authorID: "u", authorName: "Mateo",
      authorPhotoURL: nil, createdAt: Date()
    )
  }

  func testTagsUseTheProjectsOwnOrFallBackLikeTheWeb() {
    XCTAssertEqual(
      ConnectionsFormat.tags(for: collaboration(tags: [" Jazz ", "", "Bajo", "Ensayos", "Extra"], location: nil)),
      ["Jazz", "Bajo", "Ensayos"]
    )
    XCTAssertEqual(
      ConnectionsFormat.tags(for: collaboration(tags: [], location: "Lima")),
      ["Lima", "Presencial", "Nivel Experto"]
    )
  }

  func testAttendanceSaysWhenAnEncounterIsFull() {
    XCTAssertEqual(ConnectionsFormat.attendance(count: 12, capacity: 12).text, "Completo · 12/12")
    XCTAssertTrue(ConnectionsFormat.attendance(count: 12, capacity: 12).isFull)
    XCTAssertEqual(ConnectionsFormat.attendance(count: 5, capacity: 30).text, "5 de 30 asistentes")
    XCTAssertEqual(ConnectionsFormat.attendance(count: 0, capacity: nil).text, "Aún sin asistentes")
    XCTAssertEqual(ConnectionsFormat.attendance(count: 1, capacity: nil).text, "1 asistente")
    XCTAssertEqual(ConnectionsFormat.attendance(count: 7, capacity: 0).text, "7 asistentes")
  }

  func testWeekdayTimeLikeTheWeb() throws {
    let date = try XCTUnwrap(
      Calendar(identifier: .gregorian).date(from: DateComponents(year: 2026, month: 12, day: 5, hour: 20))
    )
    XCTAssertEqual(ConnectionsFormat.weekdayTime(date), "Sáb · 20:00")
    XCTAssertEqual(ConnectionsFormat.weekdayTime(nil), "Fecha por confirmar")
  }
}

final class ConnectionsProblemTests: XCTestCase {
  func testEncounterProblemSaysWhatIsMissingAndAgreesWithValidation() {
    let now = Date()
    var draft = EncounterDraft()
    draft.startAt = now.addingTimeInterval(3600)
    XCTAssertEqual(draft.problem(now: now), "Ponle un título al encuentro.")
    XCTAssertNil(draft.validated(now: now))

    draft.title = "Picnic de lectura"
    XCTAssertNil(draft.problem(now: now))
    XCTAssertNotNil(draft.validated(now: now))

    draft.capacityText = "0"
    XCTAssertEqual(draft.problem(now: now), "El aforo va de 1 a 100.000 personas.")
    XCTAssertNil(draft.validated(now: now))

    draft.capacityText = "30"
    draft.startAt = now.addingTimeInterval(-60)
    XCTAssertEqual(draft.problem(now: now), "Elige una fecha que aún no haya pasado.")
    XCTAssertNil(draft.validated(now: now))
  }

  func testCollaborationProblemSaysWhatIsMissingAndAgreesWithValidation() {
    var draft = CollaborationDraft()
    XCTAssertEqual(draft.problem(), "Ponle un título al proyecto.")
    draft.title = "Cuarteto de jazz"
    XCTAssertEqual(draft.problem(), "Cuenta el contexto en una línea.")
    draft.context = "Tocamos los viernes"
    XCTAssertEqual(draft.problem(), "Indica el rol que buscas.")
    XCTAssertNil(draft.validated())

    draft.seekingRole = "Bajista"
    XCTAssertNil(draft.problem())
    XCTAssertNotNil(draft.validated())

    draft.tagsText = "a, b, c, d, e, f, g"
    XCTAssertEqual(draft.problem(), "Máximo 6 etiquetas.")
    XCTAssertNil(draft.validated())

    draft.tagsText = String(repeating: "x", count: CollaborationDraft.tagLimit + 1)
    XCTAssertEqual(draft.problem(), "Cada etiqueta admite hasta 40 caracteres.")
    XCTAssertNil(draft.validated())
  }

  func testPlacesLeft() {
    XCTAssertEqual(EncounterDetailSheet.placesLeftText(count: 18, capacity: 30), "Quedan 12 lugares")
    XCTAssertEqual(EncounterDetailSheet.placesLeftText(count: 29, capacity: 30), "Queda 1 lugar")
    XCTAssertEqual(EncounterDetailSheet.placesLeftText(count: 30, capacity: 30), "Aforo completo")
  }
}

final class EncounterPlaceTests: XCTestCase {
  func testPickedPlaceUsesTheNameAsVenueAndTheCity() {
    let place = PickedPlace.make(title: " Parque del Amor ", locality: "Lima", administrativeArea: "Lima")
    XCTAssertEqual(place, PickedPlace(venue: "Parque del Amor", city: "Lima"))
  }

  func testPickingACityLeavesTheVenueEmpty() {
    XCTAssertEqual(
      PickedPlace.make(title: "Arequipa", locality: "arequipa", administrativeArea: nil),
      PickedPlace(venue: "", city: "arequipa")
    )
  }

  func testPickedPlaceFallsBackToTheRegionAndCutsToTheLimits() {
    let long = String(repeating: "a", count: 300)
    let place = PickedPlace.make(title: long, locality: "  ", administrativeArea: "Cusco")
    XCTAssertEqual(place.city, "Cusco")
    XCTAssertEqual(place.venue.count, EncounterDraft.venueLimit)
  }

  func testGoogleMapsLinkIsTheWebOne() throws {
    let url = try XCTUnwrap(EncounterMapLinks.googleMaps(query: "Lima, Parque del Amor"))
    let components = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false))
    XCTAssertEqual(components.scheme, "https")
    XCTAssertEqual(components.host, "www.google.com")
    XCTAssertEqual(components.path, "/maps/search/")
    XCTAssertEqual(components.queryItems?.first { $0.name == "api" }?.value, "1")
    XCTAssertEqual(components.queryItems?.first { $0.name == "query" }?.value, "Lima, Parque del Amor")
  }

  func testAppleMapsLink() throws {
    let url = try XCTUnwrap(EncounterMapLinks.appleMaps(query: "Barranco, Lima"))
    let components = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false))
    XCTAssertEqual(components.host, "maps.apple.com")
    XCTAssertEqual(components.queryItems?.first { $0.name == "q" }?.value, "Barranco, Lima")
  }

  func testMapSearchPutsTheVenueFirst() {
    XCTAssertEqual(EncounterMapLinks.searchQuery(city: "Lima", venue: "Parque del Amor"), "Parque del Amor, Lima")
    XCTAssertEqual(EncounterMapLinks.searchQuery(city: "Arequipa", venue: nil), "Arequipa")
    XCTAssertEqual(EncounterMapLinks.searchQuery(city: " ", venue: ""), nil)
  }
}
