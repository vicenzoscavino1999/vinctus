import FirebaseAuth
import FirebaseCore
import FirebaseFirestore
import FirebaseFunctions
import Foundation

protocol AccountSecurityRepo {
  func fetchAccountVisibility(uid: String) async throws -> ProfileAccountVisibility
  func setAccountVisibility(uid: String, visibility: ProfileAccountVisibility) async throws
  /// Everything in `settings.privacy` that Ajustes shows.
  func fetchPrivacyChoices(uid: String) async throws -> PrivacyChoices
  /// Saves one switch, and mirrors it to `users_public` when others read it from there.
  func setPrivacyChoice(uid: String, choice: PrivacyChoice, enabled: Bool) async throws
  func revokeOtherSessions() async throws
}

enum AccountSecurityRepoError: LocalizedError {
  case firebaseNotConfigured
  case userNotAuthenticated
  case invalidResponse

  var errorDescription: String? {
    switch self {
    case .firebaseNotConfigured:
      return "Firebase no está configurado."
    case .userNotAuthenticated:
      return "Debes iniciar sesión."
    case .invalidResponse:
      return "Respuesta inválida del servidor."
    }
  }
}

final class FirebaseAccountSecurityRepo: AccountSecurityRepo {
  private let db: Firestore?
  private let functions: Functions?

  init(db: Firestore? = nil, functions: Functions? = nil) {
    self.db = db
    self.functions = functions
  }

  func fetchAccountVisibility(uid: String) async throws -> ProfileAccountVisibility {
    guard FirebaseApp.app() != nil else { throw AccountSecurityRepoError.firebaseNotConfigured }
    guard Auth.auth().currentUser != nil else { throw AccountSecurityRepoError.userNotAuthenticated }

    let db = self.db ?? Firestore.firestore()
    let userSnap = try await db.collection(FirestoreCollections.users).document(uid).getDocument()
    if
      let data = userSnap.data(),
      let settings = data["settings"] as? [String: Any],
      let privacy = settings["privacy"] as? [String: Any],
      let raw = privacy["accountVisibility"] as? String
    {
      return raw == ProfileAccountVisibility.private.rawValue ? .private : .public
    }

    let publicSnap = try await db.collection(FirestoreCollections.usersPublic).document(uid).getDocument()
    if let raw = publicSnap.data()?["accountVisibility"] as? String {
      return raw == ProfileAccountVisibility.private.rawValue ? .private : .public
    }

    return .public
  }

  func fetchPrivacyChoices(uid: String) async throws -> PrivacyChoices {
    guard FirebaseApp.app() != nil else { throw AccountSecurityRepoError.firebaseNotConfigured }
    guard Auth.auth().currentUser != nil else { throw AccountSecurityRepoError.userNotAuthenticated }

    let db = self.db ?? Firestore.firestore()
    let userSnap = try await db.collection(FirestoreCollections.users).document(uid).getDocument()
    let settings = userSnap.data()?["settings"] as? [String: Any]
    return PrivacyChoices(privacy: settings?["privacy"] as? [String: Any])
  }

  /// Like `updatePrivacySettings` on the web: the private settings, plus the public copy of
  /// `allowDirectMessages` and `showInSearch` that the chat rule and people search read.
  func setPrivacyChoice(uid: String, choice: PrivacyChoice, enabled: Bool) async throws {
    guard FirebaseApp.app() != nil else { throw AccountSecurityRepoError.firebaseNotConfigured }
    guard Auth.auth().currentUser?.uid == uid else {
      throw AccountSecurityRepoError.userNotAuthenticated
    }

    let db = self.db ?? Firestore.firestore()
    let batch = db.batch()
    batch.setData(
      [
        "settings": ["privacy": [choice.rawValue: enabled]],
        "updatedAt": FieldValue.serverTimestamp(),
      ],
      forDocument: db.collection(FirestoreCollections.users).document(uid),
      merge: true
    )
    if choice.isMirroredPublicly {
      batch.setData(
        [choice.rawValue: enabled, "updatedAt": FieldValue.serverTimestamp()],
        forDocument: db.collection(FirestoreCollections.usersPublic).document(uid),
        merge: true
      )
    }
    try await batch.commit()
    AppLog.settings.info(
      "privacy.choice.updated choice=\(choice.rawValue, privacy: .public) enabled=\(enabled, privacy: .public)"
    )
  }

  /// Mirrors `updatePrivacySettings` in `src/shared/lib/firestore/profile.ts`: keeps both
  /// `users/{uid}.settings.privacy.accountVisibility` and `users_public/{uid}.accountVisibility` in sync.
  func setAccountVisibility(uid: String, visibility: ProfileAccountVisibility) async throws {
    guard FirebaseApp.app() != nil else { throw AccountSecurityRepoError.firebaseNotConfigured }
    guard Auth.auth().currentUser?.uid == uid else {
      throw AccountSecurityRepoError.userNotAuthenticated
    }

    let db = self.db ?? Firestore.firestore()
    let batch = db.batch()
    let userRef = db.collection(FirestoreCollections.users).document(uid)
    let publicRef = db.collection(FirestoreCollections.usersPublic).document(uid)

    batch.setData(
      [
        "settings": [
          "privacy": [
            "accountVisibility": visibility.rawValue,
          ],
        ],
        "updatedAt": FieldValue.serverTimestamp(),
      ],
      forDocument: userRef,
      merge: true
    )
    batch.setData(
      [
        "accountVisibility": visibility.rawValue,
        "updatedAt": FieldValue.serverTimestamp(),
      ],
      forDocument: publicRef,
      merge: true
    )

    try await batch.commit()
    AppLog.settings.info("privacy.visibility.updated visibility=\(visibility.rawValue, privacy: .public)")
  }

  func revokeOtherSessions() async throws {
    guard FirebaseApp.app() != nil else { throw AccountSecurityRepoError.firebaseNotConfigured }
    guard Auth.auth().currentUser != nil else { throw AccountSecurityRepoError.userNotAuthenticated }

    let callable = (functions ?? Functions.functions()).httpsCallable("revokeUserSessions")
    let result = try await callable.call()
    guard let data = result.data as? [String: Any], (data["ok"] as? Bool) == true else {
      throw AccountSecurityRepoError.invalidResponse
    }
    AppLog.settings.info("security.sessions.revoked")
  }
}
