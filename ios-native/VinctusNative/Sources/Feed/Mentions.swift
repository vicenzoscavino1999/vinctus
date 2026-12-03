import SwiftUI

/// "@Ana María" in a post or comment, like the web (`src/features/posts/model/mentions.ts`). The
/// words of a picked name are joined with no-break spaces so the mention reads as one piece; the
/// people picked travel apart as `mentions` (uids) and a Cloud Function lets them know.
enum Mentions {
  static let joiner = "\u{00A0}"
  /// firestore.rules allows at most this many per post or comment.
  static let maxCount = 10

  struct Pick: Hashable, Codable, Sendable {
    let uid: String
    let name: String
  }

  private static let openers: Set<Character> = ["(", "[", "{", "\"", "“", "¡", "¿"]
  private static let stoppers: Set<Character> = [",", ".", ";", ":", "!", "?", "(", ")", "[", "]", "{", "}", "\"", "“", "”", "¡", "¿", "@"]

  /// The "@query" being typed at the end of the text (SwiftUI's TextEditor gives no caret on
  /// iOS 17, so the list follows what was typed last).
  static func trailingQuery(in text: String) -> String? {
    guard let at = text.lastIndex(of: "@") else { return nil }
    let query = text[text.index(after: at)...]
    guard query.count <= 30, !query.contains(where: { $0.isWhitespace || $0 == "@" }) else { return nil }
    if at > text.startIndex {
      let before = text[text.index(before: at)]
      guard before.isWhitespace || openers.contains(before) else { return nil }
    }
    return String(query)
  }

  static func token(for name: String) -> String {
    "@" + name.split(whereSeparator: \.isWhitespace).joined(separator: joiner)
  }

  static func pick(uid: String, name: String, username: String?, among picks: [Pick]) -> Pick {
    if let existing = picks.first(where: { $0.uid == uid }) { return existing }
    let taken = Set(picks.map { token(for: $0.name) })
    var label = name
    if taken.contains(token(for: label)) {
      var number = 2
      if let username, !username.isEmpty { label = name + "·" + username }
      while taken.contains(token(for: label)) {
        label = name + "·" + String(number)
        number += 1
      }
    }
    return Pick(uid: uid, name: label)
  }

  /// Puts "@Name " in place of the "@query" at the end of the text.
  static func insert(_ name: String, into text: String) -> String {
    guard let query = trailingQuery(in: text) else { return text }
    return String(text.dropLast(query.count + 1)) + token(for: name) + " "
  }

  /// The people picked whose "@Name" is still in the text: once each, never the author, ten at most.
  static func mentionedUIDs(in text: String, picks: [Pick], authorUID: String?) -> [String] {
    var uids: [String] = []
    for pick in picks where pick.uid != authorUID && !uids.contains(pick.uid) {
      let token = token(for: pick.name)
      var remaining = text.startIndex..<text.endIndex
      var matched = false
      while let hit = text.range(of: token, options: .literal, range: remaining) {
        let before = hit.lowerBound == text.startIndex ? nil : text[text.index(before: hit.lowerBound)]
        let after = hit.upperBound == text.endIndex ? nil : text[hit.upperBound]
        if before.map({ $0.isWhitespace || openers.contains($0) }) ?? true,
          after.map({ $0 != Character(joiner) && ($0.isWhitespace || stoppers.contains($0)) }) ?? true {
          matched = true
          break
        }
        remaining = hit.upperBound..<text.endIndex
      }
      guard matched else { continue }
      uids.append(pick.uid)
      if uids.count >= maxCount { break }
    }
    return uids
  }

  /// The "@Name" pieces of a text, as ranges, only at the start or after a space or an opener
  /// (so an e-mail address isn't one).
  static func ranges(in text: String) -> [Range<String.Index>] {
    var result: [Range<String.Index>] = []
    var index = text.startIndex
    while let at = text[index...].firstIndex(of: "@") {
      var startsWord = true
      if at > text.startIndex {
        let before = text[text.index(before: at)]
        startsWord = before.isWhitespace || openers.contains(before)
      }
      var end = text.index(after: at)
      while end < text.endIndex, !(text[end] == " " || text[end] == "\t" || text[end].isNewline || stoppers.contains(text[end])) {
        end = text.index(after: end)
      }
      if startsWord, end > text.index(after: at) { result.append(at..<end) }
      index = end
      if index >= text.endIndex { break }
    }
    return result
  }

  /// The text with its mentions in the accent color.
  static func attributed(_ text: String) -> AttributedString {
    var result = AttributedString()
    var cursor = text.startIndex
    for range in ranges(in: text) {
      result.append(AttributedString(String(text[cursor..<range.lowerBound])))
      var mention = AttributedString(String(text[range]))
      mention.foregroundColor = VinctusTokens.Color.accent
      result.append(mention)
      cursor = range.upperBound
    }
    result.append(AttributedString(String(text[cursor...])))
    return result
  }
}

/// People to mention while typing "@" in a composer.
@MainActor
final class MentionSuggestionsModel: ObservableObject {
  @Published private(set) var results: [DiscoverUser] = []
  private(set) var picks: [Mentions.Pick] = []
  private let repo: DiscoverRepo
  private var search: Task<Void, Never>?
  private var lastQuery: String?

  init(repo: DiscoverRepo = AppRepos.discover()) {
    self.repo = repo
  }

  /// Call when the text changes.
  func update(text: String, selfUID: String?) {
    let query = Mentions.trailingQuery(in: text)
    guard query != lastQuery else { return }
    lastQuery = query
    search?.cancel()
    guard let query, !query.isEmpty else {
      results = []
      return
    }
    search = Task { [weak self, repo] in
      try? await Task.sleep(nanoseconds: 180_000_000)
      guard !Task.isCancelled else { return }
      let found = (try? await repo.searchUsers(prefix: query, limit: 6, excluding: selfUID)) ?? []
      guard !Task.isCancelled else { return }
      self?.results = found
    }
  }

  /// Writes "@Name " in place of what was being typed and remembers who it is.
  func pick(_ user: DiscoverUser, in text: String) -> String {
    let name = user.displayName.trimmingCharacters(in: .whitespacesAndNewlines)
    let pick = Mentions.pick(uid: user.uid, name: name.isEmpty ? "Usuario" : name,
      username: user.username, among: picks)
    if !picks.contains(pick) { picks.append(pick) }
    search?.cancel()
    results = []
    let next = Mentions.insert(pick.name, into: text)
    lastQuery = Mentions.trailingQuery(in: next)
    return next
  }

  func restorePicks(_ saved: [Mentions.Pick]) { picks = saved }

  func mentions(in text: String, authorUID: String?) -> [String] {
    Mentions.mentionedUIDs(in: text, picks: picks, authorUID: authorUID)
  }

  /// After sending: the next text starts with nobody picked.
  func reset() {
    search?.cancel()
    picks = []
    results = []
    lastQuery = nil
  }
}

/// The people that match the "@" being typed; a tap mentions one.
struct MentionSuggestionsList: View {
  @ObservedObject var model: MentionSuggestionsModel
  let onPick: (DiscoverUser) -> Void

  var body: some View {
    if !model.results.isEmpty {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(model.results) { user in
          Button {
            onPick(user)
          } label: {
            HStack(spacing: 10) {
              AvatarView(name: user.displayName, photoURLString: user.photoURL, size: 28)
              Text(user.displayName)
                .font(.subheadline)
                .foregroundStyle(VinctusTokens.Color.textPrimary)
                .lineLimit(1)
              if let username = user.username {
                Text("@" + username)
                  .font(.caption)
                  .foregroundStyle(VinctusTokens.Color.textMuted)
                  .lineLimit(1)
              }
              Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Mencionar a \(user.displayName)" + (user.username.map { ", @\($0)" } ?? ""))
        }
      }
      .background(VinctusTokens.Color.surface)
      .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
      .overlay(
        RoundedRectangle(cornerRadius: 14, style: .continuous)
          .stroke(VinctusTokens.Color.border.opacity(0.6), lineWidth: 1)
      )
      .accessibilityElement(children: .contain)
      .accessibilityLabel("Personas para mencionar")
    }
  }
}
