import SwiftUI

// The pieces of Vinctus forms (Publicar encuentro, Publicar proyecto): a header that says what is
// being made, quiet labels over rounded cards of rows, each row with its gold icon, choices as
// chips instead of menus, and the gold button fixed at the bottom with what is still missing.

struct VFormHeader: View {
  let eyebrow: String
  let title: String
  let subtitle: String

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(eyebrow.uppercased())
        .font(.caption.weight(.semibold))
        .tracking(1.6)
        .foregroundStyle(VinctusTokens.Color.accent)
      Text(title)
        .font(VinctusTokens.Typography.serif(30))
        .foregroundStyle(VinctusTokens.Color.textPrimary)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityAddTraits(.isHeader)
      Text(subtitle)
        .font(.subheadline)
        .foregroundStyle(VinctusTokens.Color.textSecondary)
        .fixedSize(horizontal: false, vertical: true)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// A label in small capitals over a card of rows. Put `VFormDivider()` between rows.
struct VFormSection<Content: View>: View {
  let title: String
  let footer: String?
  let content: Content

  init(_ title: String, footer: String? = nil, @ViewBuilder content: () -> Content) {
    self.title = title
    self.footer = footer
    self.content = content()
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(title.uppercased())
        .font(.caption.weight(.semibold))
        .tracking(1.2)
        .foregroundStyle(VinctusTokens.Color.textMuted)
        .padding(.leading, 4)
        .accessibilityAddTraits(.isHeader)
      VStack(spacing: 0) {
        content
      }
      .background(VinctusTokens.Color.surface, in: RoundedRectangle(cornerRadius: VinctusTokens.Radius.lg, style: .continuous))
      .overlay(
        RoundedRectangle(cornerRadius: VinctusTokens.Radius.lg, style: .continuous)
          .stroke(VinctusTokens.Color.border.opacity(0.6), lineWidth: 1)
      )
      if let footer {
        Text(footer)
          .font(.caption)
          .foregroundStyle(VinctusTokens.Color.textMuted)
          .padding(.horizontal, 4)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
  }
}

/// The hairline between two rows of a card, starting after the icons.
struct VFormDivider: View {
  var body: some View {
    Rectangle()
      .fill(VinctusTokens.Color.border.opacity(0.7))
      .frame(height: 0.5)
      .padding(.leading, 52)
  }
}

/// A row of a form card: the icon in gold on the left, then its content.
struct VFormRow<Content: View>: View {
  let systemImage: String
  let alignsTop: Bool
  let content: Content

  init(systemImage: String, alignsTop: Bool = false, @ViewBuilder content: () -> Content) {
    self.systemImage = systemImage
    self.alignsTop = alignsTop
    self.content = content()
  }

  var body: some View {
    HStack(alignment: alignsTop ? .top : .center, spacing: 12) {
      Image(systemName: systemImage)
        .font(.system(size: 15, weight: .medium))
        .foregroundStyle(VinctusTokens.Color.accent)
        .frame(width: 26, height: 22)
        .padding(.top, alignsTop ? 1 : 0)
        .accessibilityHidden(true)
      content
    }
    .padding(.horizontal, 14)
    .padding(.vertical, alignsTop ? 14 : 0)
    .frame(minHeight: 52)
  }
}

/// A text field row. Its count appears when the text gets close to the limit.
struct VFormTextField: View {
  let systemImage: String
  let placeholder: String
  @Binding var text: String
  var limit: Int?
  var isMultiline = false
  var keyboard: UIKeyboardType = .default
  var capitalization: TextInputAutocapitalization = .sentences

  private var count: Int { text.trimmingCharacters(in: .whitespacesAndNewlines).count }

  private var showsCount: Bool {
    guard let limit else { return false }
    return count >= Int(Double(limit) * 0.8)
  }

  var body: some View {
    VFormRow(systemImage: systemImage, alignsTop: isMultiline) {
      VStack(alignment: .trailing, spacing: 6) {
        field
          .keyboardType(keyboard)
          .textInputAutocapitalization(capitalization)
          .foregroundStyle(VinctusTokens.Color.textPrimary)
          .tint(VinctusTokens.Color.accent)
        if let limit, showsCount {
          Text("\(count)/\(limit)")
            .font(.caption2.monospacedDigit())
            .foregroundStyle(count > limit ? SwiftUI.Color.red : VinctusTokens.Color.textMuted)
            .accessibilityLabel("\(count) de \(limit) caracteres")
        }
      }
    }
  }

  @ViewBuilder
  private var field: some View {
    if isMultiline {
      TextField(placeholder, text: $text, axis: .vertical)
        .lineLimit(3...8)
    } else {
      TextField(placeholder, text: $text)
    }
  }
}

/// One choice among a few, as chips side by side: the chosen one in gold.
struct VChoiceChips<Option: Hashable & Identifiable>: View {
  let options: [Option]
  @Binding var selection: Option
  let title: (Option) -> String
  var systemImage: ((Option) -> String)?

  var body: some View {
    HStack(spacing: 6) {
      ForEach(options) { option in
        let isOn = option == selection
        Button {
          withAnimation(.snappy(duration: 0.2)) { selection = option }
        } label: {
          HStack(spacing: 6) {
            if let systemImage {
              Image(systemName: systemImage(option))
                .font(.caption.weight(.semibold))
            }
            Text(title(option))
              .lineLimit(1)
              .minimumScaleFactor(0.8)
          }
          .font(.subheadline.weight(isOn ? .semibold : .regular))
          .frame(maxWidth: .infinity)
          .frame(height: 38)
          .foregroundStyle(isOn ? SwiftUI.Color.black : VinctusTokens.Color.textSecondary)
          .background(
            isOn ? VinctusTokens.Color.accent : VinctusTokens.Color.surface2,
            in: RoundedRectangle(cornerRadius: 11, style: .continuous)
          )
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
      }
    }
  }
}

/// The gold button fixed under a form. While it cannot be pressed, it says why.
struct VFormSubmitBar: View {
  let title: String
  let busyTitle: String
  let problem: String?
  let isBusy: Bool
  let action: () -> Void

  var body: some View {
    VStack(spacing: 8) {
      if let problem, !isBusy {
        Text(problem)
          .font(.caption)
          .foregroundStyle(VinctusTokens.Color.textMuted)
          .multilineTextAlignment(.center)
          .transition(.opacity)
      }
      Button(action: action) {
        HStack(spacing: 8) {
          if isBusy {
            ProgressView()
              .tint(.black)
          }
          Text(isBusy ? busyTitle : title)
        }
      }
      .buttonStyle(VButtonStyle(variant: .primary))
      .disabled(problem != nil || isBusy)
      .opacity(problem == nil || isBusy ? 1 : 0.45)
    }
    .animation(.easeOut(duration: 0.2), value: problem)
    .vinctusBottomBar()
  }
}

extension View {
  /// A bar fixed under a screen (for `safeAreaInset(edge: .bottom)`): the page color with a
  /// hairline on top, so the content scrolls under it.
  func vinctusBottomBar() -> some View {
    padding(.horizontal, 20)
      .padding(.top, 12)
      .padding(.bottom, 8)
      .frame(maxWidth: .infinity)
      .background {
        VinctusTokens.Color.background
          .opacity(0.97)
          .ignoresSafeArea()
          .overlay(alignment: .top) {
            Rectangle()
              .fill(VinctusTokens.Color.border.opacity(0.6))
              .frame(height: 0.5)
          }
      }
  }
}

/// A small chip, as the tags will look once published.
struct VTagChips: View {
  let tags: [String]
  let limit: Int

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 6) {
        ForEach(tags, id: \.self) { tag in
          Text(tag)
            .font(.caption.weight(.medium))
            .lineLimit(1)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .foregroundStyle(tag.count > limit ? SwiftUI.Color.red : VinctusTokens.Color.textSecondary)
            .background(VinctusTokens.Color.surface2, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
        }
      }
    }
  }
}
