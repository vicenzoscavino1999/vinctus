import SwiftUI

/// The on/off privacy choices in `users/{uid}.settings.privacy`, the same ones as the web's
/// Privacidad y seguridad page. Missing values mean on.
struct PrivacyChoices: Equatable {
  var accountVisibility: ProfileAccountVisibility = .public
  var allowDirectMessages = true
  var showInSearch = true
  var showOnlineStatus = true
  var showLastActive = true

  static let `default` = PrivacyChoices()

  init(
    accountVisibility: ProfileAccountVisibility = .public,
    allowDirectMessages: Bool = true,
    showInSearch: Bool = true,
    showOnlineStatus: Bool = true,
    showLastActive: Bool = true
  ) {
    self.accountVisibility = accountVisibility
    self.allowDirectMessages = allowDirectMessages
    self.showInSearch = showInSearch
    self.showOnlineStatus = showOnlineStatus
    self.showLastActive = showLastActive
  }

  /// Reads `settings.privacy`; anything missing or of the wrong type stays on.
  init(privacy: [String: Any]?) {
    self.init(
      accountVisibility: (privacy?["accountVisibility"] as? String) == ProfileAccountVisibility.private.rawValue
        ? .private
        : .public,
      allowDirectMessages: (privacy?["allowDirectMessages"] as? Bool) != false,
      showInSearch: (privacy?["showInSearch"] as? Bool) != false,
      showOnlineStatus: (privacy?["showOnlineStatus"] as? Bool) != false,
      showLastActive: (privacy?["showLastActive"] as? Bool) != false
    )
  }

  subscript(choice: PrivacyChoice) -> Bool {
    get {
      switch choice {
      case .allowDirectMessages: return allowDirectMessages
      case .showInSearch: return showInSearch
      case .showOnlineStatus: return showOnlineStatus
      case .showLastActive: return showLastActive
      }
    }
    set {
      switch choice {
      case .allowDirectMessages: allowDirectMessages = newValue
      case .showInSearch: showInSearch = newValue
      case .showOnlineStatus: showOnlineStatus = newValue
      case .showLastActive: showLastActive = newValue
      }
    }
  }
}

/// One switch on the privacy section. The raw value is the Firestore field name.
enum PrivacyChoice: String, CaseIterable, Identifiable {
  case showInSearch
  case allowDirectMessages
  case showOnlineStatus
  case showLastActive

  var id: String { rawValue }

  /// Others read these from `users_public/{uid}`: the chat rule checks `allowDirectMessages` and
  /// people search skips `showInSearch == false`.
  var isMirroredPublicly: Bool {
    self == .allowDirectMessages || self == .showInSearch
  }

  var title: String {
    switch self {
    case .showInSearch: return "Aparecer en Buscar y en sugerencias"
    case .allowDirectMessages: return "Permitir mensajes directos"
    case .showOnlineStatus: return "Mostrar en línea"
    case .showLastActive: return "Mostrar última vez activo"
    }
  }

  func detail(isOn: Bool) -> String {
    switch self {
    case .showInSearch:
      return "Si lo apagas, te encuentran por tu perfil o tus publicaciones"
    case .allowDirectMessages:
      return isOn
        ? "Pueden escribirte quienes te siguen y quienes sigues"
        : "Solo pueden escribirte las personas que sigues"
    case .showOnlineStatus:
      return "Otros ven cuando estás conectado"
    case .showLastActive:
      return "Otros ven cuándo te conectaste por última vez"
    }
  }

  var systemImage: String {
    switch self {
    case .showInSearch: return "magnifyingglass"
    case .allowDirectMessages: return "bubble.left.and.bubble.right"
    case .showOnlineStatus: return "circle.fill"
    case .showLastActive: return "clock"
    }
  }
}

/// Ajustes > Privacidad: cuenta privada, the four switches and the blocked people.
struct PrivacyChoicesSection: View {
  @ObservedObject var viewModel: SettingsViewModel
  let userID: String?

  var body: some View {
    Section {
      if let privacyError = viewModel.privacyErrorMessage {
        VStack(alignment: .leading, spacing: 8) {
          Text(privacyError)
            .font(.footnote)
            .foregroundStyle(.red)
          Button("Reintentar") {
            Task { await viewModel.refreshPrivacy(userID: userID) }
          }
          .buttonStyle(.bordered)
        }
      } else {
        accountPrivateToggle
        ForEach(PrivacyChoice.allCases) { choice in
          choiceToggle(choice)
        }
      }

      NavigationLink(destination: BlockedUsersView()) {
        Label("Usuarios bloqueados", systemImage: "hand.raised")
      }
    } header: {
      Text("Privacidad")
    } footer: {
      Text("Tus chats actuales siguen igual. Aunque ocultes tu actividad, seguirás viendo la de los demás.")
    }
  }

  private var isDisabled: Bool {
    userID == nil || viewModel.isLoadingPrivacy || viewModel.isSavingPrivacy
  }

  private var accountPrivateToggle: some View {
    Toggle(
      isOn: Binding(
        get: { viewModel.accountVisibility == .private },
        set: { isPrivate in
          Task { await viewModel.setAccountPrivate(isPrivate, userID: userID) }
        }
      )
    ) {
      toggleLabel(
        title: "Cuenta privada",
        detail: "Solo seguidores aprobados ven tus publicaciones",
        systemImage: "lock"
      )
    }
    .disabled(isDisabled)
  }

  private func choiceToggle(_ choice: PrivacyChoice) -> some View {
    let isOn = viewModel.privacy[choice]
    return Toggle(
      isOn: Binding(
        get: { viewModel.privacy[choice] },
        set: { enabled in
          Task { await viewModel.setPrivacyChoice(choice, enabled: enabled, userID: userID) }
        }
      )
    ) {
      toggleLabel(title: choice.title, detail: choice.detail(isOn: isOn), systemImage: choice.systemImage)
    }
    .disabled(isDisabled)
  }

  private func toggleLabel(title: String, detail: String, systemImage: String) -> some View {
    HStack(alignment: .top, spacing: 12) {
      Image(systemName: systemImage)
        .font(.footnote)
        .foregroundStyle(.secondary)
        .frame(width: 20)
        .padding(.top, 2)
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
        Text(detail)
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
    }
  }
}
