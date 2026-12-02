import FirebaseFirestore
import SwiftUI
import UIKit

/// Ajustes > Notificaciones: push alerts on this iPhone. Turning them on asks iOS for permission
/// and saves this iPhone for the signed-in account; turning them off forgets it.
struct PushSettingsSection: View {
  let userID: String?
  @ObservedObject private var registrar = PushRegistrar.shared
  @Environment(\.scenePhase) private var scenePhase
  @State private var message: String?
  @State private var requestedValue: Bool?

  @State private var mentionsOnly: Bool?
  @State private var savingMentions = false
  @State private var mentionsError: String?

  var body: some View {
    Section {
      Toggle("Solo menciones", isOn: Binding(
        get: { mentionsOnly ?? false },
        set: { value in
          guard let userID, let previous = mentionsOnly, !savingMentions else { return }
          mentionsOnly = value
          if AppRepos.isDemo { return }
          savingMentions = true
          mentionsError = nil
          Task {
            do {
              try await Firestore.firestore().collection(FirestoreCollections.users).document(userID)
                .updateData(["settings.notifications.mentionsOnly": value])
            } catch {
              if self.userID == userID {
                mentionsOnly = previous
                mentionsError = "No se pudo guardar el cambio."
              }
            }
            savingMentions = false
          }
        }
      )).disabled(mentionsOnly == nil || savingMentions)
      if let mentionsError {
        Text(mentionsError).font(.footnote).foregroundStyle(.red)
        if mentionsOnly == nil { Button("Reintentar") { Task { await loadMentions() } } }
      }
    } header: {
      Text("Actividad y notificaciones")
    } footer: {
      Text("Muestra solo menciones en Actividad. Seguirás recibiendo solicitudes.")
    }
    .task(id: userID) { await loadMentions() }
    if registrar.isAvailable {
      Section {
        Toggle(
          isOn: Binding(
            get: { requestedValue ?? registrar.isEnabled(for: userID) },
            set: { on in
              guard let userID, requestedValue == nil else { return }
              requestedValue = on
              message = nil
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
        .disabled(userID == nil || requestedValue != nil || registrar.isBusy || registrar.isBlocked)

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

  private func loadMentions() async {
    mentionsOnly = nil
    mentionsError = nil
    guard let userID else { return }
    if AppRepos.isDemo { mentionsOnly = false; return }
    do {
      let data = try await Firestore.firestore().collection(FirestoreCollections.users).document(userID)
        .getDocument().data()
      guard !Task.isCancelled else { return }
      let settings = data?["settings"] as? [String: Any]
      mentionsOnly = (settings?["notifications"] as? [String: Any])?["mentionsOnly"] as? Bool ?? false
    } catch {
      if !Task.isCancelled { mentionsError = "No se pudo cargar la preferencia." }
    }
  }

  private var detail: String {
    if let requestedValue { return requestedValue ? "Activando avisos…" : "Desactivando avisos…" }
    if registrar.isBlocked { return "Bloqueados en Ajustes del iPhone" }
    if registrar.isEnabled(for: userID) { return "Te llegan aunque Vinctus esté cerrado" }
    return "Actividad y mensajes, aunque Vinctus esté cerrado"
  }

  private func toggle(_ on: Bool, userID: String) async {
    defer { requestedValue = nil }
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
