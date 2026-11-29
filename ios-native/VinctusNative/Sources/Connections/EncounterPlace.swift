import MapKit
import SwiftUI

// Where an encounter happens. Like the web, an encounter keeps its place as text (`city` and
// `venue`); the app looks it up in Apple Maps to show it on a map and to fill both fields from a
// search, so nothing new is saved and the web keeps reading the same fields.

/// A place picked from the search: its name or street as the venue and its city as the city,
/// cut to what firestore.rules accept.
struct PickedPlace: Equatable {
  let venue: String
  let city: String

  /// A city picked on its own ("Lima") leaves the venue empty.
  static func make(title: String, locality: String?, administrativeArea: String?) -> PickedPlace {
    let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let city = [locality, administrativeArea]
      .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
      .first { !$0.isEmpty } ?? ""
    let venue = name.caseInsensitiveCompare(city) == .orderedSame ? "" : name
    return PickedPlace(
      venue: String(venue.prefix(EncounterDraft.venueLimit)),
      city: String(city.prefix(EncounterDraft.cityLimit))
    )
  }
}

enum EncounterMapLinks {
  /// The place in Google Maps: the same link as the web's "Ver mapa".
  static func googleMaps(query: String) -> URL? {
    var components = URLComponents(string: "https://www.google.com/maps/search/")
    components?.queryItems = [URLQueryItem(name: "api", value: "1"), URLQueryItem(name: "query", value: query)]
    return components?.url
  }

  /// The place in Mapas, Apple's app.
  static func appleMaps(query: String) -> URL? {
    var components = URLComponents(string: "https://maps.apple.com/")
    components?.queryItems = [URLQueryItem(name: "q", value: query)]
    return components?.url
  }

  /// What to look up on the map: the venue first, then the city ("Parque del Amor, Lima").
  static func searchQuery(city: String?, venue: String?) -> String? {
    let parts = [venue, city]
      .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
    return parts.isEmpty ? nil : parts.joined(separator: ", ")
  }
}

// MARK: - The map of an encounter

struct EncounterMapSpot: Hashable {
  let title: String
  let latitude: Double
  let longitude: Double

  var coordinate: CLLocationCoordinate2D {
    CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
  }

  var region: MKCoordinateRegion {
    MKCoordinateRegion(center: coordinate, latitudinalMeters: 1600, longitudinalMeters: 1600)
  }
}

/// The place of an encounter on a map, with buttons to open it in Google Maps or Mapas.
struct EncounterMapCard: View {
  let city: String?
  let venue: String?
  /// The buttons to open Google Maps or Mapas (not needed while writing the place).
  var showsLinks = true
  /// While the place is being typed, wait for a pause before looking it up.
  var waitsForTyping = false

  @State private var spot: EncounterMapSpot?
  @State private var isSearching = true

  private var label: String? { ConnectionsFormat.place(city: city, venue: venue) }

  var body: some View {
    if let label {
      VStack(alignment: .leading, spacing: 0) {
        mapArea
          .frame(height: 168)
          .frame(maxWidth: .infinity)
          .clipped()

        VStack(alignment: .leading, spacing: 12) {
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "mappin.and.ellipse")
              .foregroundStyle(VinctusTokens.Color.accent)
              .accessibilityHidden(true)
            Text(label)
              .foregroundStyle(VinctusTokens.Color.textPrimary)
              .fixedSize(horizontal: false, vertical: true)
          }
          .font(.subheadline)

          if showsLinks {
            HStack(spacing: 8) {
              if let url = EncounterMapLinks.googleMaps(query: label) {
                linkButton("Google Maps", systemImage: "map", url: url)
              }
              if let url = EncounterMapLinks.appleMaps(query: label) {
                linkButton("Mapas", systemImage: "location.fill", url: url)
              }
            }
          }
        }
        .padding(14)
      }
      .background(VinctusTokens.Color.surface)
      .clipShape(RoundedRectangle(cornerRadius: VinctusTokens.Radius.lg, style: .continuous))
      .overlay(
        RoundedRectangle(cornerRadius: VinctusTokens.Radius.lg, style: .continuous)
          .stroke(VinctusTokens.Color.border.opacity(0.6), lineWidth: 1)
      )
      .task(id: label) {
        await locate(fallback: label)
      }
    }
  }

  @ViewBuilder
  private var mapArea: some View {
    if let spot {
      Map(initialPosition: .region(spot.region), interactionModes: []) {
        Marker(spot.title, coordinate: spot.coordinate)
          .tint(VinctusTokens.Color.accent)
      }
      .id(spot)
      .allowsHitTesting(false)
      .accessibilityLabel("Mapa de \(spot.title)")
    } else {
      ZStack {
        LinearGradient(
          colors: [VinctusTokens.Color.surface2, VinctusTokens.Color.surface3],
          startPoint: .topLeading,
          endPoint: .bottomTrailing
        )
        VStack(spacing: 8) {
          if isSearching {
            ProgressView()
              .tint(VinctusTokens.Color.accent)
          } else {
            Image(systemName: "mappin.slash")
              .font(.title2)
              .foregroundStyle(VinctusTokens.Color.textMuted)
          }
          Text(isSearching ? "Buscando en el mapa…" : "No encontramos este lugar en el mapa.")
            .font(.caption)
            .foregroundStyle(VinctusTokens.Color.textMuted)
        }
      }
    }
  }

  private func linkButton(_ title: String, systemImage: String, url: URL) -> some View {
    Link(destination: url) {
      Label(title, systemImage: systemImage)
        .font(.subheadline.weight(.semibold))
        .lineLimit(1)
        .frame(maxWidth: .infinity)
        .frame(height: 40)
        .foregroundStyle(VinctusTokens.Color.textPrimary)
        .background(VinctusTokens.Color.surface2, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
    }
    .accessibilityHint("Abre el lugar en \(title)")
  }

  private func locate(fallback label: String) async {
    spot = nil
    isSearching = true
    if waitsForTyping {
      try? await Task.sleep(nanoseconds: 700_000_000)
      if Task.isCancelled { return }
    }
    let request = MKLocalSearch.Request()
    request.naturalLanguageQuery = EncounterMapLinks.searchQuery(city: city, venue: venue) ?? label
    let item = try? await MKLocalSearch(request: request).start().mapItems.first
    if Task.isCancelled { return }
    if let coordinate = item?.placemark.coordinate {
      let name = [venue, city]
        .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
        .first { !$0.isEmpty } ?? label
      spot = EncounterMapSpot(title: name, latitude: coordinate.latitude, longitude: coordinate.longitude)
    }
    isSearching = false
  }
}

// MARK: - Searching a place

@MainActor
final class PlaceSearchModel: NSObject, ObservableObject {
  @Published var query = "" {
    didSet { search() }
  }

  @Published private(set) var results: [MKLocalSearchCompletion] = []
  @Published private(set) var isResolving = false
  @Published private(set) var failed = false
  /// True from a new search until Apple Maps answers it.
  @Published private(set) var isWaiting = false

  private let completer = MKLocalSearchCompleter()

  override init() {
    super.init()
    completer.delegate = self
    completer.resultTypes = [.address, .pointOfInterest]
  }

  private func search() {
    let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
    failed = false
    if text.isEmpty {
      completer.cancel()
      results = []
      isWaiting = false
    } else {
      isWaiting = true
      completer.queryFragment = text
    }
  }

  /// The picked result with its city, or just its name when the details cannot be fetched.
  func resolve(_ completion: MKLocalSearchCompletion) async -> PickedPlace {
    isResolving = true
    defer { isResolving = false }
    let request = MKLocalSearch.Request(completion: completion)
    let placemark = try? await MKLocalSearch(request: request).start().mapItems.first?.placemark
    return PickedPlace.make(
      title: completion.title,
      locality: placemark?.locality,
      administrativeArea: placemark?.administrativeArea
    )
  }
}

extension PlaceSearchModel: MKLocalSearchCompleterDelegate {
  nonisolated func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
    let results = completer.results
    Task { @MainActor in
      self.results = results
      self.failed = false
      self.isWaiting = false
    }
  }

  nonisolated func completer(_ completer: MKLocalSearchCompleter, didFailWithError error: Error) {
    Task { @MainActor in
      self.results = []
      self.failed = true
      self.isWaiting = false
    }
  }
}

/// Look up a place by its name or address and pick it, to fill the city and venue.
struct PlaceSearchSheet: View {
  let onPick: (PickedPlace) -> Void

  @Environment(\.dismiss) private var dismiss
  @StateObject private var model = PlaceSearchModel()
  @FocusState private var isFocused: Bool

  var body: some View {
    NavigationStack {
      VStack(spacing: 0) {
        searchField
          .padding(.horizontal, 16)
          .padding(.top, 8)
          .padding(.bottom, 12)

        ScrollView {
          if model.results.isEmpty {
            emptyNote
              .padding(.top, 48)
          } else {
            LazyVStack(spacing: 0) {
              ForEach(Array(model.results.enumerated()), id: \.offset) { index, completion in
                if index > 0 { VFormDivider() }
                Button {
                  pick(completion)
                } label: {
                  resultRow(completion)
                }
                .buttonStyle(.plain)
              }
            }
            .background(VinctusTokens.Color.surface, in: RoundedRectangle(cornerRadius: VinctusTokens.Radius.lg, style: .continuous))
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
          }
        }
        .scrollDismissesKeyboard(.interactively)
      }
      .background(VinctusTokens.Color.background)
      .navigationTitle("Buscar lugar")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancelar") { dismiss() }
        }
      }
      .overlay {
        if model.isResolving {
          ProgressView()
            .tint(VinctusTokens.Color.accent)
            .padding(18)
            .background(VinctusTokens.Color.surface, in: RoundedRectangle(cornerRadius: VinctusTokens.Radius.md, style: .continuous))
        }
      }
      .onAppear { isFocused = true }
    }
    .presentationDetents([.large])
  }

  private var searchField: some View {
    HStack(spacing: 10) {
      Image(systemName: "magnifyingglass")
        .foregroundStyle(VinctusTokens.Color.textMuted)
        .accessibilityHidden(true)
      TextField("Parque, café, dirección…", text: $model.query)
        .focused($isFocused)
        .submitLabel(.search)
        .autocorrectionDisabled()
        .foregroundStyle(VinctusTokens.Color.textPrimary)
        .tint(VinctusTokens.Color.accent)
      if !model.query.isEmpty {
        Button {
          model.query = ""
        } label: {
          Image(systemName: "xmark.circle.fill")
            .foregroundStyle(VinctusTokens.Color.textMuted)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Borrar búsqueda")
      }
    }
    .padding(.horizontal, 14)
    .frame(height: 46)
    .background(VinctusTokens.Color.surface2, in: RoundedRectangle(cornerRadius: VinctusTokens.Radius.md, style: .continuous))
  }

  private var emptyNote: some View {
    VStack(spacing: 10) {
      Image(systemName: model.failed ? "wifi.exclamationmark" : "map")
        .font(.system(size: 30))
        .foregroundStyle(VinctusTokens.Color.accent.opacity(0.8))
        .accessibilityHidden(true)
      Text(emptyText)
        .font(.subheadline)
        .foregroundStyle(VinctusTokens.Color.textSecondary)
        .multilineTextAlignment(.center)
      Text("Resultados de Apple Maps")
        .font(.caption2)
        .foregroundStyle(VinctusTokens.Color.textMuted)
    }
    .frame(maxWidth: .infinity)
    .padding(.horizontal, 32)
  }

  private var emptyText: String {
    if model.failed { return "No pudimos buscar ahora. Revisa tu conexión e inténtalo de nuevo." }
    if model.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      return "Escribe el nombre del lugar o su dirección."
    }
    return model.isWaiting ? "Buscando…" : "Sin resultados. Prueba con otro nombre o con la dirección."
  }

  private func resultRow(_ completion: MKLocalSearchCompletion) -> some View {
    HStack(spacing: 12) {
      Image(systemName: "mappin.circle.fill")
        .font(.title2)
        .foregroundStyle(VinctusTokens.Color.accent)
        .frame(width: 26)
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(completion.title)
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(VinctusTokens.Color.textPrimary)
          .lineLimit(1)
        if !completion.subtitle.isEmpty {
          Text(completion.subtitle)
            .font(.caption)
            .foregroundStyle(VinctusTokens.Color.textMuted)
            .lineLimit(2)
        }
      }
      Spacer(minLength: 0)
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 12)
    .contentShape(Rectangle())
  }

  private func pick(_ completion: MKLocalSearchCompletion) {
    guard !model.isResolving else { return }
    Task {
      let place = await model.resolve(completion)
      onPick(place)
      dismiss()
    }
  }
}
