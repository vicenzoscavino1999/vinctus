import FirebaseCore
import FirebaseFirestore
import FirebaseStorage
import Foundation

struct GroupSummary: Identifiable, Hashable {
  let id: String
  let name: String
  let description: String
  let categoryID: String?
  var ownerID: String? = nil
  let visibility: ProfileAccountVisibility
  let iconURL: String?
  let memberCount: Int
  let updatedAt: Date
}

struct GroupPostPreview: Identifiable, Hashable {
  let id: String
  let title: String
  let authorID: String?
  let authorName: String
  let createdAt: Date?
  var feedItem: FeedItem? = nil

  var resolvedFeedItem: FeedItem {
    feedItem ?? FeedItem(
      id: id,
      authorID: authorID,
      authorName: authorName,
      text: title,
      createdAt: createdAt,
      likeCount: 0,
      commentCount: 0,
      title: title
    )
  }
}

struct GroupMemberPreview: Identifiable, Hashable {
  let uid: String
  let name: String
  let photoURL: String?
  let role: String
  let joinedAt: Date?

  var id: String { uid }
}

struct GroupDetail: Identifiable, Hashable {
  let id: String
  let name: String
  let description: String
  let categoryID: String?
  let ownerID: String?
  let visibility: ProfileAccountVisibility
  let iconURL: String?
  let memberCount: Int
  let postsPerWeek: Int
  let createdAt: Date?
  let updatedAt: Date?
  let recentPosts: [GroupPostPreview]
  let topMembers: [GroupMemberPreview]
  let isFromCache: Bool
}

struct GroupsPage {
  let items: [GroupSummary]
  let isFromCache: Bool
}

/// Where the signed-in user stands with a group, for its join button (like the web's
/// `getGroupActionLabel` in DiscoverPage).
enum GroupMembershipStatus: Equatable {
  case owner
  case member
  case pending
  case none

  func buttonTitle(isPrivate: Bool) -> String {
    switch self {
    case .owner: return "Tu grupo"
    case .member: return "Unido"
    case .pending: return "Pendiente"
    case .none: return isPrivate ? "Solicitar" : "Unirme"
    }
  }

  var isJoined: Bool { self == .owner || self == .member }
}

/// The fields the owner can change, like the web's `updateGroup` (GroupEditPage).
struct GroupUpdate: Equatable {
  // Limits of `isValidGroupUpdate` in firestore.rules.
  static let nameLimit = Limits.Groups.nameMaxLength
  static let descriptionLimit = Limits.Groups.descriptionMaxLength

  var name: String
  var description: String
  var categoryID: String?
  var visibility: ProfileAccountVisibility
  var iconURL: String?

  /// Trims the text and returns nil when the rules would reject it.
  func validated() -> GroupUpdate? {
    var copy = self
    copy.name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    copy.description = description.trimmingCharacters(in: .whitespacesAndNewlines)
    copy.categoryID = categoryID.flatMap { $0.isEmpty ? nil : $0 }
    guard !copy.name.isEmpty, copy.name.count <= Self.nameLimit,
          !copy.description.isEmpty, copy.description.count <= Self.descriptionLimit
    else { return nil }
    return copy
  }
}

protocol GroupsRepo {
  func fetchGroups(limit: Int) async throws -> GroupsPage
  func groupsNamed(_ name: String) async throws -> [GroupSummary]
  func fetchGroupDetail(groupID: String, recentPostLimit: Int, topMemberLimit: Int) async throws -> GroupDetail?
  func isMember(groupID: String, uid: String) async throws -> Bool
  /// Joins a public group, like the web's `joinPublicGroup`. Private groups need a request on the web.
  func joinGroup(groupID: String, uid: String) async throws
  func leaveGroup(groupID: String, uid: String) async throws
  func membershipStatus(groupID: String, ownerID: String?, uid: String) async throws -> GroupMembershipStatus
  /// Asks the owner of a private group to let the user in, like the web's `sendGroupJoinRequest`.
  func requestToJoin(groupID: String, groupName: String, ownerID: String, uid: String) async throws
  /// Only the owner can update the group (firestore.rules).
  func updateGroup(groupID: String, _ update: GroupUpdate) async throws
  /// Uploads a new icon to `groups/{ownerId}/{groupId}/icon/`, like the web's `uploadGroupIcon`.
  func uploadGroupIcon(ownerID: String, groupID: String, jpegData: Data) async throws -> String
  /// Creates a group owned by `ownerID`, like the web's `createGroup`: the group, then the
  /// owner's admin membership on both sides. The group is removed if the membership fails.
  func createGroup(_ draft: GroupUpdate, ownerID: String) async throws -> String
  /// Adds someone to a group the signed-in user owns, like the web's `addGroupMember`.
  func addMember(groupID: String, uid: String) async throws
  /// The groups `uid` belongs to, newest membership first, like the web's
  /// `subscribeToUserMemberships` (`users/{uid}/memberships`).
  func fetchMyGroups(uid: String, limit: Int) async throws -> [GroupSummary]
}

extension GroupsRepo {
  func groupsNamed(_ name: String) async throws -> [GroupSummary] {
    try await fetchGroups(limit: 50).items.filter { $0.name == name }
  }
}

enum GroupsRepoError: LocalizedError {
  case firebaseNotConfigured
  case missingSnapshot
  case privateGroup
  case alreadyMember
  case requestAlreadySent
  case invalidUpdate

  var errorDescription: String? {
    switch self {
    case .firebaseNotConfigured:
      return "Firebase no está configurado."
    case .missingSnapshot:
      return "No se pudo cargar grupos."
    case .privateGroup:
      return "Este grupo es privado: envía una solicitud para unirte."
    case .alreadyMember:
      return "Ya eres miembro de este grupo."
    case .requestAlreadySent:
      return "Ya enviaste una solicitud para este grupo."
    case .invalidUpdate:
      return "Completa el nombre y la descripción."
    }
  }
}

final class FirebaseGroupsRepo: GroupsRepo {
  private let db: Firestore?

  init(db: Firestore? = nil) {
    self.db = db
  }

  func groupsNamed(_ name: String) async throws -> [GroupSummary] {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }
    let query = (db ?? Firestore.firestore()).collection(FirestoreCollections.groups)
      .whereField("name", isEqualTo: name).limit(to: 10)
    let (snapshot, _) = try await getDocumentsWithFallback(query)
    return snapshot.documents.map { mapGroupSummary(id: $0.documentID, data: $0.data()) }
  }

  func fetchGroups(limit: Int) async throws -> GroupsPage {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }

    let db = self.db ?? Firestore.firestore()
    let pageSize = max(1, min(60, limit))

    let query = db.collection(FirestoreCollections.groups)
      .order(by: "updatedAt", descending: true)
      .limit(to: pageSize)

    let (snapshot, isFromCache) = try await getDocumentsWithFallback(query)
    let groups = snapshot.documents.map { mapGroupSummary(id: $0.documentID, data: $0.data()) }

    return GroupsPage(items: groups, isFromCache: isFromCache || snapshot.metadata.isFromCache)
  }

  func fetchGroupDetail(groupID: String, recentPostLimit: Int = 3, topMemberLimit: Int = 3) async throws -> GroupDetail? {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }

    let normalizedGroupID = groupID.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !normalizedGroupID.isEmpty else { return nil }

    let db = self.db ?? Firestore.firestore()

    let groupRef = db.collection(FirestoreCollections.groups).document(normalizedGroupID)
    let (groupDoc, groupFromCache) = try await getDocumentWithFallback(groupRef)
    guard let groupData = groupDoc.data() else { return nil }

    let postsLimit = max(1, min(10, recentPostLimit))
    let membersLimit = max(1, min(12, topMemberLimit))

    let membersQuery = db.collection(FirestoreCollections.groups)
      .document(normalizedGroupID)
      .collection(FirestoreSubcollections.members)
      .order(by: "joinedAt", descending: true)
      .limit(to: membersLimit)

    async let recentResult = PostReadClient.read(view: "group", id: normalizedGroupID, limit: postsLimit)
    async let weeklyResult = PostReadClient.read(view: "groupSummary", id: normalizedGroupID)
    async let membersResult = getDocumentsWithFallback(membersQuery)
    let recent = try await recentResult
    let weekly = try await weeklyResult

    let memberDocs: [QueryDocumentSnapshot]
    let membersFromCache: Bool
    do {
      let (membersSnapshot, fromCache) = try await membersResult
      memberDocs = membersSnapshot.documents
      membersFromCache = fromCache || membersSnapshot.metadata.isFromCache
    } catch where FirestoreValue.isPermissionDenied(error) {
      // Private groups restrict member list reads to active members and the owner.
      memberDocs = []
      membersFromCache = false
    }

    let memberProfiles = await fetchMemberProfiles(db: db, memberDocs: memberDocs)

    let topMembers = memberDocs.map { doc in
      let data = doc.data()
      let role = FirestoreValue.string(data["role"]) ?? "member"
      let joinedAt = FirestoreValue.date(data["joinedAt"])
      let profile = memberProfiles[doc.documentID]
      return GroupMemberPreview(
        uid: doc.documentID,
        name: profile?.name ?? "Usuario",
        photoURL: profile?.photoURL,
        role: role,
        joinedAt: joinedAt
      )
    }

    let recentPosts = recent.items.map { row in
      let data = row.fields
      let item = FirebaseFeedRepo.feedItem(id: row.id, data: data)
      let title = FirestoreValue.string(data["title"]) ?? FirestoreValue.string(data["text"]) ?? FirestoreValue.string(data["content"]) ?? "Publicacion"

      let authorName: String = {
        if
          let authorSnapshot = data["authorSnapshot"] as? [String: Any],
          let displayName = FirestoreValue.string(authorSnapshot["displayName"])
        {
          return displayName
        }
        return FirestoreValue.string(data["authorName"]) ?? "Usuario"
      }()

      return GroupPostPreview(
        id: row.id,
        title: normalizedPostTitle(title),
        authorID: item.authorID,
        authorName: authorName,
        createdAt: FirestoreValue.date(data["createdAt"]),
        feedItem: item
      )
    }

    let visibility = (groupData["visibility"] as? String) == ProfileAccountVisibility.private.rawValue
      ? ProfileAccountVisibility.private
      : ProfileAccountVisibility.public

    let isFromCache = groupFromCache || membersFromCache

    return GroupDetail(
      id: groupDoc.documentID,
      name: FirestoreValue.string(groupData["name"]) ?? "Grupo",
      description: FirestoreValue.string(groupData["description"]) ?? "",
      categoryID: FirestoreValue.string(groupData["categoryId"]),
      ownerID: FirestoreValue.string(groupData["ownerId"]),
      visibility: visibility,
      iconURL: FirestoreValue.string(groupData["iconUrl"]),
      memberCount: FirestoreValue.int(groupData["memberCount"]) ?? max(memberDocs.count, 0),
      postsPerWeek: weekly.weeklyPosts,
      createdAt: FirestoreValue.date(groupData["createdAt"]),
      updatedAt: FirestoreValue.date(groupData["updatedAt"]),
      recentPosts: recentPosts,
      topMembers: topMembers,
      isFromCache: isFromCache
    )
  }

  func isMember(groupID: String, uid: String) async throws -> Bool {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }
    let db = self.db ?? Firestore.firestore()
    let ref = db.collection(FirestoreCollections.groups).document(groupID)
      .collection(FirestoreSubcollections.members).document(uid)
    return try await ref.getDocument(source: .server).exists
  }

  /// Mirrors `joinPublicGroup` / `joinGroupWithSync` in `src/shared/lib/firestore/groups.ts`.
  func joinGroup(groupID: String, uid: String) async throws {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }
    let db = self.db ?? Firestore.firestore()
    let groupRef = db.collection(FirestoreCollections.groups).document(groupID)
    let memberRef = groupRef.collection(FirestoreSubcollections.members).document(uid)
    let membershipRef = db.collection(FirestoreCollections.users).document(uid)
      .collection(FirestoreSubcollections.memberships).document(groupID)

    _ = try await db.runTransaction { tx, errorPointer in
      do {
        let groupDoc = try tx.getDocument(groupRef)
        guard let data = groupDoc.data() else { throw GroupsRepoError.missingSnapshot }
        if (data["visibility"] as? String) == ProfileAccountVisibility.private.rawValue {
          throw GroupsRepoError.privateGroup
        }

        let memberDoc = try tx.getDocument(memberRef)
        let membershipDoc = try tx.getDocument(membershipRef)

        if !memberDoc.exists {
          tx.setData(
            [
              "uid": uid,
              "groupId": groupID,
              "role": "member",
              "joinedAt": FieldValue.serverTimestamp(),
            ],
            forDocument: memberRef
          )
        }
        if !membershipDoc.exists {
          tx.setData(
            [
              "groupId": groupID,
              "joinedAt": FieldValue.serverTimestamp(),
            ],
            forDocument: membershipRef
          )
        }
      } catch {
        errorPointer?.pointee = error as NSError
      }
      return nil
    }
  }

  /// Mirrors `leaveGroupWithSync` in `src/shared/lib/firestore/groups.ts`.
  func leaveGroup(groupID: String, uid: String) async throws {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }
    let db = self.db ?? Firestore.firestore()
    let batch = db.batch()
    batch.deleteDocument(db.collection(FirestoreCollections.groups).document(groupID)
      .collection(FirestoreSubcollections.members).document(uid))
    batch.deleteDocument(db.collection(FirestoreCollections.users).document(uid)
      .collection(FirestoreSubcollections.memberships).document(groupID))
    try await batch.commit()
  }

  func membershipStatus(groupID: String, ownerID: String?, uid: String) async throws -> GroupMembershipStatus {
    if ownerID == uid { return .owner }
    if try await isMember(groupID: groupID, uid: uid) { return .member }
    let db = self.db ?? Firestore.firestore()
    // Only pending requests, like the web's `getGroupJoinStatus`: an older rejected or accepted
    // request must not hide a newer pending one or block re-applying after leaving.
    let requestsQuery = db.collection(FirestoreCollections.groupRequests)
      .whereField("fromUid", isEqualTo: uid)
      .whereField("groupId", isEqualTo: groupID)
      .whereField("status", isEqualTo: "pending")
      .limit(to: 1)
    let requests: QuerySnapshot?
    if let serverRequests = try? await requestsQuery.getDocuments(source: .server) {
      requests = serverRequests
    } else {
      requests = try? await requestsQuery.getDocuments()
    }
    return requests?.documents.isEmpty == false ? .pending : .none
  }

  /// Mirrors `sendGroupJoinRequest` in `src/shared/lib/firestore/groups.ts`.
  func requestToJoin(groupID: String, groupName: String, ownerID: String, uid: String) async throws {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }
    let db = self.db ?? Firestore.firestore()
    let status = try await membershipStatus(groupID: groupID, ownerID: ownerID, uid: uid)
    switch status {
    case .owner, .member:
      throw GroupsRepoError.alreadyMember
    case .pending:
      throw GroupsRepoError.requestAlreadySent
    case .none:
      break
    }

    let profile = (try? await db.collection(FirestoreCollections.usersPublic).document(uid).getDocument().data()) ?? [:]
    var request: [String: Any] = [
      "groupId": groupID,
      "groupName": String(groupName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Limits.GroupRequests.groupNameMaxLength)),
      "fromUid": uid,
      "toUid": ownerID,
      "status": "pending",
      "message": NSNull(),
      "fromUserName": NSNull(),
      "fromUserPhoto": NSNull(),
      "createdAt": FieldValue.serverTimestamp(),
      "updatedAt": FieldValue.serverTimestamp(),
    ]
    if let name = FirestoreValue.string(profile["displayName"]) {
      request["fromUserName"] = String(name.prefix(Limits.GroupRequests.fromUserNameMaxLength))
    }
    if let photo = FirestoreValue.string(profile["photoURL"]),
       photo.count <= Limits.GroupRequests.fromUserPhotoMaxLength {
      request["fromUserPhoto"] = photo
    }
    try await db.collection(FirestoreCollections.groupRequests).document().setData(request)
  }

  /// Mirrors `updateGroup` in `src/shared/lib/firestore/groups.ts`.
  func updateGroup(groupID: String, _ update: GroupUpdate) async throws {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }
    guard let update = update.validated() else { throw GroupsRepoError.invalidUpdate }
    let db = self.db ?? Firestore.firestore()
    var fields: [String: Any] = [
      "name": update.name,
      "description": update.description,
      "visibility": update.visibility.rawValue,
      "updatedAt": FieldValue.serverTimestamp(),
    ]
    fields["categoryId"] = update.categoryID ?? NSNull()
    fields["iconUrl"] = update.iconURL ?? NSNull()
    try await db.collection(FirestoreCollections.groups).document(groupID).updateData(fields)
  }

  func createGroup(_ draft: GroupUpdate, ownerID: String) async throws -> String {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }
    guard let draft = draft.validated() else { throw GroupsRepoError.invalidUpdate }
    let db = self.db ?? Firestore.firestore()
    let groupRef = db.collection(FirestoreCollections.groups).document()
    let groupID = groupRef.documentID

    // Fields of `isValidGroupCreate` in firestore.rules.
    var fields: [String: Any] = [
      "name": draft.name,
      "description": draft.description,
      "visibility": draft.visibility.rawValue,
      "ownerId": ownerID,
      "memberCount": 1,
      "createdAt": FieldValue.serverTimestamp(),
      "updatedAt": FieldValue.serverTimestamp(),
    ]
    fields["categoryId"] = draft.categoryID ?? NSNull()
    fields["iconUrl"] = draft.iconURL ?? NSNull()
    try await groupRef.setData(fields)

    let batch = db.batch()
    batch.setData(
      ["uid": ownerID, "groupId": groupID, "role": "admin", "joinedAt": FieldValue.serverTimestamp()],
      forDocument: groupRef.collection(FirestoreSubcollections.members).document(ownerID)
    )
    batch.setData(
      ["groupId": groupID, "joinedAt": FieldValue.serverTimestamp()],
      forDocument: db.collection(FirestoreCollections.users).document(ownerID)
        .collection(FirestoreSubcollections.memberships).document(groupID)
    )
    do {
      try await batch.commit()
    } catch {
      try? await groupRef.delete()
      throw error
    }
    return groupID
  }

  func addMember(groupID: String, uid: String) async throws {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }
    let db = self.db ?? Firestore.firestore()
    let memberRef = db.collection(FirestoreCollections.groups).document(groupID)
      .collection(FirestoreSubcollections.members).document(uid)
    if try await memberRef.getDocument().exists { return }

    // memberCount is kept by the onGroupMemberCreated function, as on the web.
    let batch = db.batch()
    batch.setData(
      ["uid": uid, "groupId": groupID, "role": "member", "joinedAt": FieldValue.serverTimestamp()],
      forDocument: memberRef
    )
    batch.setData(
      ["groupId": groupID, "joinedAt": FieldValue.serverTimestamp()],
      forDocument: db.collection(FirestoreCollections.users).document(uid)
        .collection(FirestoreSubcollections.memberships).document(groupID)
    )
    try await batch.commit()
  }

  func fetchMyGroups(uid: String, limit: Int) async throws -> [GroupSummary] {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }
    let db = self.db ?? Firestore.firestore()
    let memberships = try await db.collection(FirestoreCollections.users).document(uid)
      .collection(FirestoreSubcollections.memberships)
      .order(by: "joinedAt", descending: true)
      .limit(to: max(1, min(50, limit)))
      .getDocuments()
    let ids = memberships.documents.map(\.documentID)
    guard !ids.isEmpty else { return [] }

    // At most 30 ids per "in" query.
    var byID: [String: GroupSummary] = [:]
    for start in stride(from: 0, to: ids.count, by: 30) {
      let chunk = Array(ids[start..<min(start + 30, ids.count)])
      let snapshot = try await db.collection(FirestoreCollections.groups)
        .whereField(FieldPath.documentID(), in: chunk)
        .getDocuments()
      for doc in snapshot.documents {
        byID[doc.documentID] = mapGroupSummary(id: doc.documentID, data: doc.data())
      }
    }
    // Groups that no longer exist are skipped.
    return ids.compactMap { byID[$0] }
  }

  func uploadGroupIcon(ownerID: String, groupID: String, jpegData: Data) async throws -> String {
    guard FirebaseApp.app() != nil else { throw GroupsRepoError.firebaseNotConfigured }
    let millis = Int64(Date().timeIntervalSince1970 * 1000)
    let path = StoragePaths.groupIcon(userID: ownerID, groupID: groupID, filename: "\(millis).jpg")
    let ref = Storage.storage().reference(withPath: path)
    let metadata = StorageMetadata()
    metadata.contentType = "image/jpeg"
    _ = try await ref.putDataAsync(jpegData, metadata: metadata)
    return try await ref.downloadURL().absoluteString
  }

  private func fetchMemberProfiles(
    db: Firestore,
    memberDocs: [QueryDocumentSnapshot]
  ) async -> [String: (name: String, photoURL: String?)] {
    await withTaskGroup(of: (String, (String, String?)).self) { group in
      for memberDoc in memberDocs {
        let uid = memberDoc.documentID
        group.addTask {
          let publicRef = db.collection(FirestoreCollections.usersPublic).document(uid)
          if let (publicDoc, _) = try? await self.getDocumentWithFallback(publicRef),
             let data = publicDoc.data() {
            let name = FirestoreValue.string(data["displayName"]) ?? FirestoreValue.string(data["username"]) ?? "Usuario"
            let photoURL = FirestoreValue.string(data["photoURL"])
            return (uid, (name, photoURL))
          }

          let privateRef = db.collection(FirestoreCollections.users).document(uid)
          if let (privateDoc, _) = try? await self.getDocumentWithFallback(privateRef),
             let privateData = privateDoc.data() {
            let name = FirestoreValue.string(privateData["displayName"]) ?? FirestoreValue.string(privateData["username"]) ?? "Usuario"
            let photoURL = FirestoreValue.string(privateData["photoURL"])
            return (uid, (name, photoURL))
          }

          return (uid, ("Usuario", nil))
        }
      }

      var result: [String: (name: String, photoURL: String?)] = [:]
      for await (uid, profile) in group {
        result[uid] = profile
      }
      return result
    }
  }

  private func mapGroupSummary(id: String, data: [String: Any]) -> GroupSummary {
    let visibility = (data["visibility"] as? String) == ProfileAccountVisibility.private.rawValue
      ? ProfileAccountVisibility.private
      : ProfileAccountVisibility.public

    return GroupSummary(
      id: id,
      name: FirestoreValue.string(data["name"]) ?? "Grupo",
      description: FirestoreValue.string(data["description"]) ?? "",
      categoryID: FirestoreValue.string(data["categoryId"]),
      ownerID: FirestoreValue.string(data["ownerId"]),
      visibility: visibility,
      iconURL: FirestoreValue.string(data["iconUrl"]),
      memberCount: FirestoreValue.int(data["memberCount"]) ?? 0,
      updatedAt: FirestoreValue.date(data["updatedAt"]) ?? FirestoreValue.date(data["createdAt"]) ?? Date()
    )
  }

  private func normalizedPostTitle(_ text: String) -> String {
    let normalized = text.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !normalized.isEmpty else { return "Publicación" }
    if normalized.count <= 90 { return normalized }
    let endIndex = normalized.index(normalized.startIndex, offsetBy: 87)
    return String(normalized[..<endIndex]) + "..."
  }

  private func getDocumentsWithFallback(_ query: Query) async throws -> (QuerySnapshot, Bool) {
    do {
      let snapshot = try await query.getDocuments(source: .server)
      return (snapshot, false)
    } catch {
      if FirestoreValue.isPermissionDenied(error) {
        throw error
      }
      let cachedSnapshot = try await query.getDocuments(source: .cache)
      return (cachedSnapshot, true)
    }
  }

  private func getDocumentWithFallback(_ ref: DocumentReference) async throws -> (DocumentSnapshot, Bool) {
    do {
      let snapshot = try await ref.getDocument(source: .server)
      return (snapshot, false)
    } catch {
      if FirestoreValue.isPermissionDenied(error) {
        throw error
      }
      let cachedSnapshot = try await ref.getDocument(source: .cache)
      return (cachedSnapshot, true)
    }
  }
}
