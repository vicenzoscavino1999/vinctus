import SwiftUI
import WebKit

/// The embedded player identifies the installed app through the HTML base URL.
struct YouTubeEmbedView: UIViewRepresentable {
  let videoID: String

  static func referrer(bundleID: String?) -> URL? {
    guard let id = bundleID?.lowercased(), !id.isEmpty,
      id.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "." || $0 == "-") })
    else { return nil }
    return URL(string: "https://\(id)/")
  }

  func makeUIView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.allowsInlineMediaPlayback = true
    configuration.mediaTypesRequiringUserActionForPlayback = []
    let webView = WKWebView(frame: .zero, configuration: configuration)
    webView.isOpaque = false
    webView.backgroundColor = .black
    webView.scrollView.isScrollEnabled = false
    return webView
  }

  func updateUIView(_ webView: WKWebView, context: Context) {
    guard context.coordinator.loadedVideoID != videoID else { return }
    guard let referrer = Self.referrer(bundleID: Bundle.main.bundleIdentifier) else { return }
    context.coordinator.loadedVideoID = videoID
    webView.loadHTMLString(Self.html(videoID: videoID), baseURL: referrer)
  }

  func makeCoordinator() -> Coordinator { Coordinator() }

  final class Coordinator {
    var loadedVideoID: String?
  }

  /// Only the characters of YouTube's video ids get into the page.
  static func html(videoID: String) -> String {
    guard YouTubeLink.videoID(from: videoID) == videoID else {
      return "<!doctype html><html><body style=\"margin:0;background:#000\"></body></html>"
    }
    return """
    <!doctype html><html><head>
    <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
    <style>html,body{margin:0;height:100%;background:#000}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}</style>
    </head><body>
    <iframe src="https://www.youtube-nocookie.com/embed/\(videoID)?playsinline=1&autoplay=1&rel=0"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>
    </body></html>
    """
  }
}
