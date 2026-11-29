import SwiftUI

// The web's modals for Conexiones: CreateCollaborationModal, CollaborationDetailModal,
// CreateEventModal and EventDetailModal (`src/features/collaborations|events/components/`).

struct CreateCollaborationSheet: View {
  @Environment(\.dismiss) private var dismiss
  @State private var draft = CollaborationDraft()
  let isSubmitting: Bool
  let onPublish: (CollaborationDraft) async -> Bool

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 26) {
          VFormHeader(
            eyebrow: "Proyecto",
            title: "Encuentra a quien te falta",
            subtitle: "Cuenta qué estás haciendo y a quién buscas. Te escribirá quien quiera sumarse."
          )

          VFormSection("El proyecto") {
            VFormTextField(
              systemImage: "sparkles",
              placeholder: "Título del proyecto",
              text: $draft.title,
              limit: CollaborationDraft.titleLimit
            )
            VFormDivider()
            VFormTextField(
              systemImage: "text.quote",
              placeholder: "Contexto en una línea",
              text: $draft.context,
              limit: CollaborationDraft.contextLimit
            )
            VFormDivider()
            VFormTextField(
              systemImage: "person.crop.circle.badge.plus",
              placeholder: "Rol que buscas (ej. Bajista)",
              text: $draft.seekingRole,
              limit: CollaborationDraft.seekingRoleLimit
            )
          }

          VFormSection("Modalidad") {
            VChoiceChips(
              options: CollaborationMode.allCases,
              selection: $draft.mode,
              title: { $0.label },
              systemImage: { $0 == .virtual ? "video" : "person.2" }
            )
            .padding(10)
            if draft.mode == .presencial {
              VFormDivider()
              VFormTextField(
                systemImage: "mappin.and.ellipse",
                placeholder: "Ciudad o lugar",
                text: $draft.location,
                limit: CollaborationDraft.locationLimit,
                capitalization: .words
              )
            }
          }

          VFormSection("Nivel") {
            VChoiceChips(
              options: CollaborationLevel.allCases,
              selection: $draft.level,
              title: { $0.label }
            )
            .padding(10)
          }

          VFormSection(
            "Tema y etiquetas",
            footer: "Etiquetas separadas por comas: hasta \(CollaborationDraft.maxTags), de \(CollaborationDraft.tagLimit) caracteres como máximo."
          ) {
            VFormTextField(
              systemImage: "lightbulb",
              placeholder: "Tema (opcional)",
              text: $draft.topic,
              limit: CollaborationDraft.topicLimit
            )
            VFormDivider()
            VFormTextField(
              systemImage: "tag",
              placeholder: "música, jazz, grabación",
              text: $draft.tagsText,
              capitalization: .never
            )
            if !draft.tags.isEmpty {
              HStack(spacing: 8) {
                VTagChips(tags: draft.tags, limit: CollaborationDraft.tagLimit)
                Text("\(draft.tags.count)/\(CollaborationDraft.maxTags)")
                  .font(.caption2.monospacedDigit())
                  .foregroundStyle(
                    draft.tags.count > CollaborationDraft.maxTags ? SwiftUI.Color.red : VinctusTokens.Color.textMuted
                  )
              }
              .padding(.leading, 52)
              .padding(.trailing, 14)
              .padding(.bottom, 12)
            }
          }
        }
        .padding(.horizontal, 20)
        .padding(.top, 8)
        .padding(.bottom, 24)
      }
      .scrollDismissesKeyboard(.interactively)
      .background(VinctusTokens.Color.background)
      .safeAreaInset(edge: .bottom) {
        VFormSubmitBar(
          title: "Publicar proyecto",
          busyTitle: "Publicando…",
          problem: draft.problem(),
          isBusy: isSubmitting,
          action: publish
        )
      }
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancelar") { dismiss() }
            .disabled(isSubmitting)
        }
      }
    }
    .presentationDetents([.large])
    .interactiveDismissDisabled(isSubmitting)
  }

  private func publish() {
    Task {
      if await onPublish(draft) { dismiss() }
    }
  }
}

struct CreateEncounterSheet: View {
  @Environment(\.dismiss) private var dismiss
  @State private var draft = EncounterDraft()
  @State private var isSearchingPlace = false
  let isSubmitting: Bool
  let onPublish: (EncounterDraft) async -> Bool

  private var trimmedCity: String { draft.city.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var trimmedVenue: String { draft.venue.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 26) {
          VFormHeader(
            eyebrow: "Encuentro",
            title: "Reúne a tu comunidad",
            subtitle: "Una fecha, un lugar y un motivo para verse en persona."
          )

          VFormSection("Qué") {
            VFormTextField(
              systemImage: "sparkles",
              placeholder: "Título del encuentro",
              text: $draft.title,
              limit: EncounterDraft.titleLimit
            )
          }

          VFormSection("Cuándo") {
            EncounterDateRow(date: $draft.startAt)
          }

          VFormSection("Dónde", footer: "Búscalo en el mapa para llenar la ciudad y el lugar, o escríbelos tú.") {
            Button {
              isSearchingPlace = true
            } label: {
              VFormRow(systemImage: "magnifyingglass") {
                Text("Buscar en el mapa")
                  .foregroundStyle(VinctusTokens.Color.accent)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                  .font(.caption.weight(.semibold))
                  .foregroundStyle(VinctusTokens.Color.textMuted)
              }
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            VFormDivider()
            VFormTextField(
              systemImage: "building.2",
              placeholder: "Ciudad",
              text: $draft.city,
              limit: EncounterDraft.cityLimit,
              capitalization: .words
            )
            VFormDivider()
            VFormTextField(
              systemImage: "mappin.and.ellipse",
              placeholder: "Lugar o dirección",
              text: $draft.venue,
              limit: EncounterDraft.venueLimit,
              capitalization: .words
            )
          }

          if !trimmedCity.isEmpty || !trimmedVenue.isEmpty {
            EncounterMapCard(
              city: trimmedCity,
              venue: trimmedVenue,
              showsLinks: false,
              waitsForTyping: true
            )
          }

          VFormSection("Detalles") {
            VFormTextField(
              systemImage: "person.2",
              placeholder: "Aforo (opcional)",
              text: $draft.capacityText,
              keyboard: .numberPad
            )
            VFormDivider()
            VFormTextField(
              systemImage: "text.alignleft",
              placeholder: "De qué se trata (opcional)",
              text: $draft.description,
              limit: EncounterDraft.descriptionLimit,
              isMultiline: true
            )
          }
        }
        .padding(.horizontal, 20)
        .padding(.top, 8)
        .padding(.bottom, 24)
      }
      .scrollDismissesKeyboard(.interactively)
      .background(VinctusTokens.Color.background)
      .safeAreaInset(edge: .bottom) {
        VFormSubmitBar(
          title: "Publicar encuentro",
          busyTitle: "Publicando…",
          problem: draft.problem(),
          isBusy: isSubmitting,
          action: publish
        )
      }
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancelar") { dismiss() }
            .disabled(isSubmitting)
        }
      }
      .sheet(isPresented: $isSearchingPlace) {
        PlaceSearchSheet { place in
          if !place.venue.isEmpty { draft.venue = place.venue }
          if !place.city.isEmpty { draft.city = place.city }
        }
      }
    }
    .presentationDetents([.large])
    .interactiveDismissDisabled(isSubmitting)
  }

  private func publish() {
    Task {
      if await onPublish(draft) { dismiss() }
    }
  }
}

/// The day of an encounter as a small calendar leaf: the month in gold over the day.
struct EncounterDateTile: View {
  let date: Date?
  var size: CGFloat = 54

  var body: some View {
    VStack(spacing: 1) {
      Text(ConnectionsFormat.month(date))
        .font(.caption2.weight(.bold))
        .tracking(1.2)
        .foregroundStyle(VinctusTokens.Color.accent)
      Text(ConnectionsFormat.day(date))
        .font(.system(size: size * 0.42, weight: .semibold, design: .rounded))
        .foregroundStyle(VinctusTokens.Color.textPrimary)
    }
    .frame(width: size, height: size)
    .background(VinctusTokens.Color.surface2, in: RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
    .overlay(
      RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
        .stroke(VinctusTokens.Color.border.opacity(0.6), lineWidth: 1)
    )
    .accessibilityHidden(true)
  }
}

private struct EncounterDateRow: View {
  @Binding var date: Date

  var body: some View {
    HStack(spacing: 14) {
      EncounterDateTile(date: date)
      VStack(alignment: .leading, spacing: 8) {
        Text(ConnectionsFormat.fullDate(date))
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(VinctusTokens.Color.textPrimary)
          .lineLimit(2)
        DatePicker("Fecha y hora", selection: $date, in: Date()..., displayedComponents: [.date, .hourAndMinute])
          .labelsHidden()
          .tint(VinctusTokens.Color.accent)
      }
      Spacer(minLength: 0)
    }
    .padding(14)
  }
}

struct CollaborationDetailSheet: View {
  @Environment(\.dismiss) private var dismiss
  @State private var message = ""
  @State private var isConfirmingDelete = false

  let collaboration: Collaboration
  let relation: CollaborationRelation
  let isSubmitting: Bool
  let onRequest: (String) async -> Bool
  let onDelete: () async -> Bool

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: VinctusTokens.Spacing.lg) {
          VStack(alignment: .leading, spacing: VinctusTokens.Spacing.sm) {
            Text(collaboration.context.uppercased())
              .font(.caption.weight(.medium))
              .tracking(1.4)
              .foregroundStyle(VinctusTokens.Color.textMuted)
            Text(collaboration.title)
              .font(VinctusTokens.Typography.serif(28))
              .foregroundStyle(VinctusTokens.Color.textPrimary)
          }

          HStack(spacing: VinctusTokens.Spacing.sm) {
            AvatarView(name: collaboration.authorName, photoURLString: collaboration.authorPhotoURL, size: 36)
            VStack(alignment: .leading, spacing: 2) {
              Text(collaboration.authorName)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(VinctusTokens.Color.textPrimary)
              Text(ConnectionsFormat.relativeAge(collaboration.createdAt))
                .font(.caption)
                .foregroundStyle(VinctusTokens.Color.textMuted)
            }
          }

          VCard {
            VStack(alignment: .leading, spacing: VinctusTokens.Spacing.sm) {
              detailRow("Busca", collaboration.seekingRole)
              detailRow("Modalidad", collaboration.mode.label)
              if let location = collaboration.location { detailRow("Ubicación", location) }
              detailRow("Nivel", collaboration.level.label)
              if let topic = collaboration.topic, !topic.isEmpty { detailRow("Tema", topic) }
            }
          }

          if !collaboration.tags.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
              HStack(spacing: 6) {
                ForEach(collaboration.tags, id: \.self) { ConnectionsChip(text: $0) }
              }
            }
          }

          actions
        }
        .padding(20)
      }
      .background(VinctusTokens.Color.background)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cerrar") { dismiss() }
        }
      }
      .confirmationDialog("¿Eliminar este proyecto?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
        Button("Eliminar", role: .destructive) {
          Task {
            if await onDelete() { dismiss() }
          }
        }
      } message: {
        Text("Las solicitudes pendientes se marcarán como rechazadas.")
      }
    }
  }

  @ViewBuilder
  private var actions: some View {
    switch relation {
    case .own:
      VButton("Eliminar proyecto", variant: .destructive) { isConfirmingDelete = true }
        .disabled(isSubmitting)
    case .requested:
      VButton("Solicitud enviada", variant: .secondary) {}
        .disabled(true)
    case .available:
      VStack(alignment: .leading, spacing: VinctusTokens.Spacing.sm) {
        TextField("Mensaje para el autor (opcional)", text: $message, axis: .vertical)
          .lineLimit(2...5)
          .padding(VinctusTokens.Spacing.md)
          .background(VinctusTokens.Color.surface2)
          .clipShape(RoundedRectangle(cornerRadius: VinctusTokens.Radius.sm, style: .continuous))
        VButton(isSubmitting ? "Enviando…" : "Quiero colaborar") {
          Task {
            if await onRequest(message) { dismiss() }
          }
        }
        .disabled(isSubmitting)
      }
    }
  }

  private func detailRow(_ title: String, _ value: String) -> some View {
    HStack(alignment: .firstTextBaseline) {
      Text(title)
        .font(.subheadline)
        .foregroundStyle(VinctusTokens.Color.textMuted)
      Spacer()
      Text(value)
        .font(.subheadline)
        .foregroundStyle(VinctusTokens.Color.textPrimary)
        .multilineTextAlignment(.trailing)
    }
  }
}

/// An encounter in full, like the web's EventDetailModal: when and what, what it is about, where
/// (on a map, with Google Maps and Mapas), who is going, and the button to attend.
struct EncounterDetailSheet: View {
  @Environment(\.dismiss) private var dismiss
  @StateObject private var vm: EncounterDetailViewModel
  @State private var isConfirmingDelete = false
  let uid: String?
  let onDeleted: () -> Void

  init(encounter: Encounter, repo: ConnectionsRepo, uid: String?, onDeleted: @escaping () -> Void) {
    _vm = StateObject(wrappedValue: EncounterDetailViewModel(encounter: encounter, repo: repo))
    self.uid = uid
    self.onDeleted = onDeleted
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 24) {
          hero

          if let description = vm.encounter.description, !description.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
              sectionLabel("Sobre el encuentro")
              Text(description)
                .font(.body)
                .foregroundStyle(VinctusTokens.Color.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
            }
          }

          if ConnectionsFormat.place(city: vm.encounter.city, venue: vm.encounter.venue) != nil {
            VStack(alignment: .leading, spacing: 8) {
              sectionLabel("Dónde")
              EncounterMapCard(city: vm.encounter.city, venue: vm.encounter.venue)
            }
          }

          VStack(alignment: .leading, spacing: 8) {
            sectionLabel("Quiénes van")
            attendanceCard
          }

          if let error = vm.errorMessage {
            Text(error)
              .font(.footnote)
              .foregroundStyle(.red)
          }
        }
        .padding(.horizontal, 20)
        .padding(.top, 8)
        .padding(.bottom, 24)
      }
      .background(VinctusTokens.Color.background)
      .safeAreaInset(edge: .bottom) {
        actions
          .vinctusBottomBar()
      }
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cerrar") { dismiss() }
        }
      }
      .confirmationDialog("¿Eliminar este encuentro?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
        Button("Eliminar", role: .destructive) {
          Task {
            if await vm.delete(uid: uid) {
              onDeleted()
              dismiss()
            }
          }
        }
      }
      .task(id: uid) {
        await vm.load(uid: uid)
      }
    }
  }

  private var hero: some View {
    HStack(alignment: .top, spacing: 14) {
      EncounterDateTile(date: vm.encounter.startAt, size: 60)
      VStack(alignment: .leading, spacing: 6) {
        Text(ConnectionsFormat.fullDate(vm.encounter.startAt))
          .font(.subheadline.weight(.medium))
          .foregroundStyle(VinctusTokens.Color.accent)
        Text(vm.encounter.title)
          .font(VinctusTokens.Typography.serif(28))
          .foregroundStyle(VinctusTokens.Color.textPrimary)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityAddTraits(.isHeader)
        if !vm.encounter.isPublic {
          Label("Privado", systemImage: "lock.fill")
            .font(.caption)
            .foregroundStyle(VinctusTokens.Color.textMuted)
        }
      }
    }
  }

  private func sectionLabel(_ title: String) -> some View {
    Text(title.uppercased())
      .font(.caption.weight(.semibold))
      .tracking(1.2)
      .foregroundStyle(VinctusTokens.Color.textMuted)
      .accessibilityAddTraits(.isHeader)
  }

  private var attendeeCount: Int { vm.attendeesCount ?? 0 }

  private var attendanceCard: some View {
    VCard {
      VStack(alignment: .leading, spacing: 12) {
        HStack {
          Label(attendanceText, systemImage: "person.2.fill")
            .font(.subheadline.weight(.medium))
            .foregroundStyle(VinctusTokens.Color.textPrimary)
          Spacer()
          if vm.isAttending {
            ConnectionsChip(text: "Asistirás", isOutlined: true)
          }
        }
        if let capacity = vm.encounter.capacity, capacity > 0 {
          ProgressView(value: Double(min(attendeeCount, capacity)), total: Double(capacity))
            .tint(VinctusTokens.Color.accent)
          Text(Self.placesLeftText(count: attendeeCount, capacity: capacity))
            .font(.caption)
            .foregroundStyle(VinctusTokens.Color.textMuted)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  private var attendanceText: String {
    let people = attendeeCount == 1 ? "1 asistente" : "\(attendeeCount) asistentes"
    if let capacity = vm.encounter.capacity, capacity > 0 {
      return "\(people) de \(capacity)"
    }
    return people
  }

  /// "Quedan 12 lugares", "Queda 1 lugar" or "Aforo completo".
  static func placesLeftText(count: Int, capacity: Int) -> String {
    let left = capacity - count
    if left <= 0 { return "Aforo completo" }
    return left == 1 ? "Queda 1 lugar" : "Quedan \(left) lugares"
  }

  @ViewBuilder
  private var actions: some View {
    if vm.isOwner(uid: uid) {
      VButton("Eliminar encuentro", variant: .destructive) { isConfirmingDelete = true }
        .disabled(vm.isBusy)
    } else if vm.isAttending {
      VButton(vm.isBusy ? "Actualizando…" : "Ya no asistiré", variant: .secondary) {
        Task { await vm.toggleAttendance(uid: uid) }
      }
      .disabled(vm.isBusy)
    } else if vm.isFull {
      VButton("Aforo completo", variant: .secondary) {}
        .disabled(true)
    } else {
      VButton(vm.isBusy ? "Actualizando…" : "Asistiré") {
        Task { await vm.toggleAttendance(uid: uid) }
      }
      .disabled(vm.isBusy)
    }
  }
}
