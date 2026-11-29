# Architecture of the native app

SwiftUI app that reads and writes the same Firebase data as the web app (`src/`).

## Folders (`Sources/`)

| Folder         | Contents                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------ |
| `App/`         | Entry point, root and tab views, `AppRepos` (data sources), demo data                      |
| `Shared/`      | Design system, avatar, `FirestoreValue` helpers, connectivity, legal                       |
| `Auth/`        | Sign-in screen, auth repo and view model, age checks, profile bootstrap                    |
| `Discover/`    | Discover tab (stories, latest posts, people, trends, groups), search                       |
| `Feed/`        | Full feed (opened from Discover), post detail, comments, creating posts, likes and follows |
| `Chat/`        | Messages tab: direct and group conversations                                               |
| `Connections/` | Conexiones tab: collaborations (publish, request) and encounters (attend)                  |
| `Groups/`      | Group list and detail, join and leave                                                      |
| `Stories/`     | Stories bar, viewer and photo stories (24 hours)                                           |
| `Collections/` | Private collections of links and notes                                                     |
| `Profile/`     | Profile screen, its sections, followers lists, profile editing                             |
| `Moderation/`  | Reports, blocking, blocked users                                                           |
| `AI/`          | Chat con IA, Arena IA, AI consent                                                          |
| `Settings/`    | Settings, account deletion                                                                 |

The bottom bar (`App/MainTabView.swift`) has the same five tabs, order and icons as the web's
mobile bar (`src/app/routes/AppLayout.tsx`): Descubrir, Buscar, Mensajes (#), Conexiones and
Perfil. Change both together.

XcodeGen (`project.yml`) turns each folder into an Xcode group, so a new file only has to be
placed in the right folder. The generated `VinctusNative.xcodeproj` is not committed (only its
`Package.resolved`): run `xcodegen generate` after pulling.

## Layers

Each feature follows the same path:

```
View  →  ViewModel (screen state, @MainActor)  →  Repo protocol  →  Firebase implementation
```

- **Views never call Firebase.** They get data through a repo protocol.
- **Views don't call repos either.** Anything that loads or saves goes through a view model, also
  in small pieces like a button, a profile section or a sheet (`LikeButton` → `LikeViewModel`).
  The view creates it with `@StateObject` in its `init`. When the view needs something from the
  environment (the signed-in user, `BlockedUsersStore`), it passes it to the view model's method.
- **Repos are created in one place: `App/AppRepos.swift`.** Views and view models take a repo in
  their initializer, with an `AppRepos.x()` default. Don't write `FirebaseXRepo()` anywhere else.
- **`Shared/` doesn't use any feature.** Code that opens a feature's screen, like the top bar's
  buttons (`App/TopBarNavigation.swift`), goes in `App/`.
- **Demo mode:** screenshot builds (`SCREENSHOTS` flag, `-VinctusDemo` launch argument) get the
  sample repos from `AppRepos`, so screens can be checked without Firebase. Each feature keeps its
  own in its folder (`SampleFeedRepo.swift`); the people and groups they share are in
  `App/DemoData.swift`.
- **Same data as the web:** collection names, the limits both apps check and the Storage paths of
  uploads come from `shared/firestore-contract.json` at the repository root.
  `npm run contract:generate` turns it into `Shared/FirestoreContract.swift`
  (`FirestoreCollections`, `FirestoreSubcollections`, `Limits`, `StoragePaths`, `StorageMaxBytes`,
  `StorageContentTypes`), the web's `src/shared/lib/firestore/firestoreContract.ts` and copies for
  the Cloud Functions and the Vercel APIs, so use those constants instead of literals. To add or
  change a name, a limit or a path, edit the JSON and regenerate: CI fails when a generated file is
  out of date, and a web
  test checks the JSON against `firestore.rules` and `storage.rules`.
  Each repo still mirrors a file in `src/shared/lib/firestore/` and says which one in a comment:
  keep field names and document ids identical, and check `firestore.rules` when writing a new
  field.
- **Firestore values:** read loose fields with `FirestoreValue.string/int/double/date`, and use
  the `async` Firebase APIs (`try await ref.getDocument()`) instead of callback wrappers.

## Tests

`Tests/` runs without Firebase: view models get the fakes in `Tests/Fakes/` (one per repo), and data
rules (conversation ids, report fields, contribution checks) are plain functions tested directly.
When a screen gets new logic, put it in its view model or a `static func` so it can be tested.

`IntegrationTests/` runs the real `Firebase…Repo` classes against the Auth, Firestore, Storage and
Functions emulators, which load the repo's `firestore.rules` and `storage.rules` and run its Cloud
Functions. A write the web accepts but the app shapes differently fails here. Each test signs up its own emulator users (the profile
documents come from `FirebaseUserProfileBootstrapRepo`, as in the app) and creates its own groups,
so tests don't share data. When a repo gets a new write, add a test that makes it. On a Mac, from
the repository root (build the Functions first with `npm run functions:build`):

```bash
firebase emulators:exec --project vinctus-dev --only auth,firestore,storage,functions \
  "xcodebuild test -project ios-native/VinctusNative/VinctusNative.xcodeproj \
    -scheme VinctusNative-Integration -destination 'platform=iOS Simulator,name=iPhone 17'"
```

A few tests depend on Cloud Functions: the Arena callables (`getArenaPersonas`, `getArenaUsage`)
and the account-deletion trigger. The rest check that a write is allowed, not what the triggers do
next (counters, accepted follow requests).

## Checks

`.github/workflows/ios-native.yml` builds the app and runs the unit tests (`Tests/`) on every push
or pull request that changes `ios-native/`, and its `integration` job runs `IntegrationTests/`
against the emulators. It also runs when `firestore.rules`, `storage.rules`, `firebase.json`,
`functions/`, `shared/firestore-contract.json` or `scripts/release-ios-testflight.sh` change.
A manual run with `upload_to_testflight` signs the app and uploads it to TestFlight after approval
in the `ios-release` environment: `release_target=staging` only from `testflight/vinctus-staging`
(app **Vinctus QA**, Firebase `vinctus-staging`), `release_target=production` from any other
allowed branch (Firebase `vinctus-daf32`). Steps and secrets: `docs/testflight-sin-mac.md`.
`.github/workflows/ios-screenshots.yml` takes screenshots of the demo mode and pushes them to the
`ios-screenshots` branch.
