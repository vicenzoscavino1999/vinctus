import Foundation

enum LegalConfig {
  static var privacyPolicyURL: URL {
    urlValue(for: "VINCTUS_PRIVACY_URL", fallback: "https://vinctus.vercel.app/privacy.html")
  }

  static var termsOfServiceURL: URL {
    urlValue(for: "VINCTUS_TERMS_URL", fallback: "https://vinctus.vercel.app/terms.html")
  }

  static var communityGuidelinesURL: URL {
    urlValue(for: "VINCTUS_COMMUNITY_GUIDELINES_URL", fallback: "https://vinctus.vercel.app/community-guidelines.html")
  }

  static var supportURL: URL {
    urlValue(for: "VINCTUS_SUPPORT_URL", fallback: "https://vinctus.vercel.app/support.html")
  }

  static var supportEmail: String {
    stringValue(for: "VINCTUS_SUPPORT_EMAIL", fallback: "vicenzoscavino52@gmail.com")
  }

  static var securityEmail: String {
    stringValue(for: "VINCTUS_SECURITY_EMAIL", fallback: "vicenzoscavino52@gmail.com")
  }

  /// Host of the web API routes (`api/chat`).
  static var apiBaseURL: URL {
    if AppEnvironment.current == .staging {
      return URL(string: "https://vinctus-staging.vercel.app")!
    }
    return urlValue(for: "VINCTUS_API_BASE_URL", fallback: "https://vinctus.vercel.app")
  }

  static var aiConsentDescription: String {
    "Chat con IA y Arena IA envían lo que escribes a proveedores externos de IA (Google Gemini y NVIDIA) para generar respuestas. No se envían tu correo ni tu nombre."
  }

  private static func stringValue(for key: String, fallback: String) -> String {
    let raw = (Bundle.main.object(forInfoDictionaryKey: key) as? String)?
      .trimmingCharacters(in: .whitespacesAndNewlines)
    return (raw?.isEmpty == false) ? raw! : fallback
  }

  private static func urlValue(for key: String, fallback: String) -> URL {
    let value = stringValue(for: key, fallback: fallback)
    return URL(string: value) ?? URL(string: fallback)!
  }
}
