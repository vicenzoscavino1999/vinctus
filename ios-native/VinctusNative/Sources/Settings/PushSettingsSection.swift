import SwiftUI
import UIKit

/// Ajustes > Notificaciones: push alerts on this iPhone. Turning them on asks iOS for permission
/// and saves this iPhone for the signed-in account; turning them off forgets it.
struct PushSettingsSection: View {
  let userID: String?
  @ObservedObject private var registrar = PushRegistrar.shared
  @Environment(\.scenePhase) private var scenePhase
  @State private var message: String?

  var body: some View {
    if registrar.isAvailable {
      Section {
        Toggle(
          isOn: Binding(
            get: { registrar.isEnabled(for: userID) },
            set: { on in
              guard let userID else { return }
              Task { await toggle(on, userID: userID) }
            }
          )
        ) {
          HStack(alignment: .top, spacing: 12) {
            Image(systemName: "bell.badge")
              .font(.footnote)
              .foregroundStyle(.secondary)
              .frame(width: 20)
              .padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
              Text("Avisos en este iPhone")
              Text(detail)
                .font(.footnote)
                .foregroundStyle(.secondary)
            }
          }
        }
        .disabled(userID == nil || registrar.isBusy || registrar.isBlocked)

        if registrar.isBlocked {
          Button("Abrir Ajustes del iPhone") {
            if let url = URL(string: UIApplication.openSettingsURLString) {
              UIApplication.shared.open(url)
            }
          }
        }

        if let message {
          Text(message)
            .font(.footnote)
            .foregroundStyle(.red)
        }
      } header: {
        Text("Notificaciones")
      } footer: {
        Text("“Me gusta”, comentarios, menciones, seguidores y mensajes. Los chats silenciados no avisan.")
      }
      .task { await registrar.refreshAuthorization() }
      .onChange(of: scenePhase) { _, phase in
        // Back from iPhone Settings, where alerts may have been allowed or blocked.
        if phase == .active { Task { await registrar.refreshAuthorization() } }
      }
    }
  }

  private var detail: String {
    if registrar.isBlocked { return "Bloqueados en Ajustes del iPhone" }
    if registrar.isEnabled(for: userID) { return "Te llegan aunque Vinctus esté cerrado" }
    return "Actividad y mensajes, aunque Vinctus esté cerrado"
  }

  private func toggle(_ on: Bool, userID: String) async {
    message = nil
    switch await registrar.setEnabled(on, uid: userID) {
    case .on, .off:
      break
    case .denied:
      message = "Sin permiso no podemos avisarte. Puedes darlo en Ajustes del iPhone."
    case .failed:
      message = on
        ? "No pudimos activar los avisos. Inténtalo de nuevo."
        : "No pudimos desactivar los avisos. Inténtalo de nuevo."
    }
  }
}
