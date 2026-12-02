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
  init(privacy: [String: Any]?, publicProfile: [String: Any]? = nil) {
    self.init(
      accountVisibility: (privacy?["accountVisibility"] as? String).flatMap(ProfileAccountVisibility.init(rawValue:))
        ?? (publicProfile?["accountVisibility"] as? String).flatMap(ProfileAccountVisibility.init(rawValue:))
        ?? .public,
      allowDirectMessages: (privacy?["allowDirectMessages"] as? Bool) ?? (publicProfile?["allowDirectMessages"] as? Bool) ?? true,
      showInSearch: (privacy?["showInSearch"] as? Bool) ?? (publicProfile?["showInSearch"] as? Bool) ?? true,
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

enum PrivacyControl: Hashable {
  case account
  case choice(PrivacyChoice)

  var isPresence: Bool {
    self == .choice(.showOnlineStatus) || self == .choice(.showLastActive)
  }
}

extension PrivacyChoices {
  subscript(control: PrivacyControl) -> Bool {
    get {
      switch control {
      case .account: return accountVisibility == .private
      case .choice(let choice): return self[choice]
      }
    }
    set {
      switch control {
      case .account: accountVisibility = newValue ? .private : .public
      case .choice(let choice): self[choice] = newValue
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
      } else if userID != nil && viewModel.privacyLoadedFor == userID {
        privacyToggle(.account, title: "Cuenta privada",
                      detail: "Solo seguidores aprobados ven tus publicaciones", systemImage: "lock")
        ForEach(PrivacyChoice.allCases) { choice in
          privacyToggle(.choice(choice), title: choice.title,
                        detail: choice.detail(isOn: viewModel.privacy[choice]), systemImage: choice.systemImage)
        }
      } else if userID != nil {
        ProgressView("Cargando privacidad…")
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

  private func privacyToggle(
    _ control: PrivacyControl, title: String, detail: String, systemImage: String
  ) -> some View {
    let isSaving = viewModel.pendingPrivacy.contains(control)
    return Toggle(isOn: Binding(
      get: { viewModel.privacy[control] },
      set: { enabled in
        viewModel.setPrivacy(control, enabled: enabled, userID: userID)
      }
    )) {
      VStack(alignment: .leading, spacing: 4) {
        toggleLabel(title: title, detail: detail, systemImage: systemImage)
        if isSaving {
          Text("Guardando…").font(.caption).foregroundStyle(.secondary)
        } else if viewModel.failedPrivacy.contains(control) {
          Text("No se pudo guardar. Vuelve a tocar el interruptor.")
            .font(.caption).foregroundStyle(.red)
        }
      }
    }
    .disabled(isSaving)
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
