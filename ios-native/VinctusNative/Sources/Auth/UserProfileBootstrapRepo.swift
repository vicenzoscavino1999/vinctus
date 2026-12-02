import FirebaseAuth
import FirebaseCore
import FirebaseFirestore
import Foundation

protocol UserProfileBootstrapRepo {
  /// Creates `users/{uid}` + `users_public/{uid}` for new accounts and backfills missing fields.
  func ensureCurrentUserProfile() async throws
}

enum UserProfileBootstrapRepoError: LocalizedError {
  case firebaseNotConfigured
  case missingSnapshot

  var errorDescription: String? {
    switch self {
    case .firebaseNotConfigured:
      return "Firebase no está configurado."
    case .missingSnapshot:
      return "No se pudo cargar el perfil."
    }
  }
}

/// Native counterpart of `ensureUserProfile` in `src/app/providers/AuthContext.tsx`.
/// Keep both in sync: the rest of the app expects these docs to exist after sign-in.
final class FirebaseUserProfileBootstrapRepo: UserProfileBootstrapRepo {
  private let db: Firestore?

  init(db: Firestore? = nil) {
    self.db = db
  }

  func ensureCurrentUserProfile() async throws {
    guard FirebaseApp.app() != nil else { throw UserProfileBootstrapRepoError.firebaseNotConfigured }
    // Anonymous sessions are debug-only (technical login) and should not get profile docs.
    guard let user = Auth.auth().currentUser, !user.isAnonymous else { return }

    let db = self.db ?? Firestore.firestore()
    let userRef = db.collection(FirestoreCollections.users).document(user.uid)
    let publicRef = db.collection(FirestoreCollections.usersPublic).document(user.uid)
    _ = try await db.runTransaction { transaction, errorPointer in
      do {
        let snapshot = try transaction.getDocument(userRef)
        let publicSnapshot = try transaction.getDocument(publicRef)
        self.prepareProfile(user: user, snapshot: snapshot, publicSnapshot: publicSnapshot, transaction: transaction)
      } catch {
        errorPointer?.pointee = error as NSError
      }
      return nil
    }
    AppLog.profile.info("ensureUserProfile.success")
  }

  private func prepareProfile(
    user: User, snapshot: DocumentSnapshot, publicSnapshot: DocumentSnapshot, transaction: Transaction
  ) {

    let authDisplayName = FirestoreValue.string(user.displayName)
    let authPhotoURL = FirestoreValue.string(user.photoURL?.absoluteString)
    let email = user.email
    let phoneNumber = user.phoneNumber

    let isNewUser = !snapshot.exists
    let resolvedDisplayName: String?
    let resolvedPhotoURL: String?
    var choices = PrivacyChoices(privacy: nil, publicProfile: publicSnapshot.data())

    if isNewUser {
      resolvedDisplayName = authDisplayName
      resolvedPhotoURL = authPhotoURL
      var privacy = Self.defaultPrivacy
      privacy["accountVisibility"] = choices.accountVisibility.rawValue
      privacy["allowDirectMessages"] = choices.allowDirectMessages
      privacy["showInSearch"] = choices.showInSearch
      transaction.setData([
        "uid": user.uid,
        "displayName": nullable(authDisplayName),
        "displayNameLowercase": nullable(authDisplayName?.lowercased()),
        "email": nullable(email),
        "photoURL": nullable(authPhotoURL),
        "phoneNumber": nullable(phoneNumber),
        "reputation": 0,
        "karmaGlobal": 0,
        "karmaByInterest": [String: Any](),
        "settings": [
          "privacy": privacy,
          "notifications": Self.defaultNotifications,
        ],
        "createdAt": FieldValue.serverTimestamp(),
        "updatedAt": FieldValue.serverTimestamp(),
      ], forDocument: snapshot.reference)
    } else {
      let data = snapshot.data() ?? [:]
      let storedDisplayName = FirestoreValue.string(data["displayName"])
      let storedPhotoURL = FirestoreValue.string(data["photoURL"])
      let settings = data["settings"] as? [String: Any]
      let privacy = settings?["privacy"] as? [String: Any]
      choices = PrivacyChoices(privacy: privacy, publicProfile: publicSnapshot.data())

      resolvedDisplayName = storedDisplayName ?? authDisplayName
      resolvedPhotoURL = storedPhotoURL ?? authPhotoURL
      var updates: [String: Any] = [:]
      if storedDisplayName == nil, let authDisplayName {
        updates["displayName"] = authDisplayName
        updates["displayNameLowercase"] = authDisplayName.lowercased()
      } else if
        let storedDisplayName,
        data["displayNameLowercase"] as? String != storedDisplayName.lowercased()
      {
        updates["displayNameLowercase"] = storedDisplayName.lowercased()
      }

      if storedPhotoURL == nil, let authPhotoURL {
        updates["photoURL"] = authPhotoURL
      }

      if data["email"] as? String != email {
        updates["email"] = nullable(email)
      }

      if data["phoneNumber"] as? String != phoneNumber {
        updates["phoneNumber"] = nullable(phoneNumber)
      }

      if (privacy?["accountVisibility"] as? String).flatMap(ProfileAccountVisibility.init(rawValue:)) == nil {
        updates["settings.privacy.accountVisibility"] = choices.accountVisibility.rawValue
      }
      if !(privacy?["allowDirectMessages"] is Bool) {
        updates["settings.privacy.allowDirectMessages"] = choices.allowDirectMessages
      }
      if !(privacy?["showInSearch"] is Bool) {
        updates["settings.privacy.showInSearch"] = choices.showInSearch
      }
      if settings?["notifications"] == nil {
        updates["settings.notifications"] = Self.defaultNotifications
      }

      if !updates.isEmpty {
        updates["updatedAt"] = FieldValue.serverTimestamp()
        transaction.updateData(updates, forDocument: snapshot.reference)
      }
    }

    var publicPayload: [String: Any] = [
      "uid": user.uid,
      "displayName": nullable(resolvedDisplayName),
      "displayNameLowercase": nullable(resolvedDisplayName?.lowercased()),
      "photoURL": nullable(resolvedPhotoURL),
      "accountVisibility": choices.accountVisibility.rawValue,
      "allowDirectMessages": choices.allowDirectMessages,
      "showInSearch": choices.showInSearch,
      "updatedAt": FieldValue.serverTimestamp(),
    ]

    if isNewUser && !publicSnapshot.exists {
      publicPayload["reputation"] = 0
      publicPayload["karmaGlobal"] = 0
      publicPayload["karmaByInterest"] = [String: Any]()
    }

    transaction.setData(publicPayload, forDocument: publicSnapshot.reference, merge: true)
  }

  private static let defaultPrivacy: [String: Any] = [
    "accountVisibility": "public",
    "allowDirectMessages": true,
    "showOnlineStatus": true,
    "showLastActive": true,
    "showInSearch": true,
    "blockedUsers": [String](),
  ]

  private static let defaultNotifications: [String: Any] = [
    "pushEnabled": true,
    "emailEnabled": true,
    "mentionsOnly": false,
    "weeklyDigest": false,
    "productUpdates": true,
  ]

  private func nullable(_ value: String?) -> Any {
    value ?? NSNull()
  }
}
