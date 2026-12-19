import SwiftUI
import WebKit

/// What the YouTube page tells the story.
enum YouTubeStoryEvent: Equatable {
  case playing
  case time(current: Double, duration: Double)
  case ended
  case failed

  /// A message posted by the page (`window.webkit.messageHandlers.vinctus`). "ready" is handled
  /// by the player view itself.
  static func parse(_ body: Any) -> YouTubeStoryEvent? {
    guard let message = body as? [String: Any], let name = message["event"] as? String else { return nil }
    switch name {
    case "playing":
      return .playing
    case "time":
      let current = (message["current"] as? NSNumber)?.doubleValue ?? 0
      let duration = (message["duration"] as? NSNumber)?.doubleValue ?? 0
      return .time(current: current, duration: duration)
    case "ended":
      return .ended
    case "error":
      return .failed
    default:
      return nil
    }
  }
}

/// A YouTube Short inside a story. It uses YouTube's IFrame player API without YouTube's controls:
/// the story handles taps (previous/next), holding (pause), sound and the progress bar, and the page
/// reports the video's time and its end, so the bar fills and the story moves on by itself.
/// The page is loaded with the Vinctus site as base URL, because YouTube's embeds need a referring
/// page.
struct YouTubeStoryPlayer: UIViewRepresentable {
  let videoID: String
  let isPaused: Bool
  let isMuted: Bool
  let restartCount: Int
  let onEvent: @MainActor (YouTubeStoryEvent) -> Void

  static let messageName = "vinctus"

  func makeCoordinator() -> Coordinator {
    Coordinator(onEvent: onEvent)
  }

  func makeUIView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.allowsInlineMediaPlayback = true
    configuration.allowsPictureInPictureMediaPlayback = false
    configuration.mediaTypesRequiringUserActionForPlayback = []
    configuration.userContentController.add(WeakScriptMessageHandler(context.coordinator), name: Self.messageName)
    let webView = WKWebView(frame: .zero, configuration: configuration)
    webView.isOpaque = false
    webView.backgroundColor = .black
    webView.scrollView.backgroundColor = .black
    webView.scrollView.isScrollEnabled = false
    // The story's gestures sit on top; YouTube gets no taps.
    webView.isUserInteractionEnabled = false
    context.coordinator.webView = webView
    return webView
  }

  func updateUIView(_ webView: WKWebView, context: Context) {
    let coordinator = context.coordinator
    coordinator.onEvent = onEvent
    if coordinator.loadedVideoID != videoID {
      coordinator.loadedVideoID = videoID
      coordinator.reset()
      webView.loadHTMLString(Self.html(videoID: videoID, muted: isMuted), baseURL: LegalConfig.apiBaseURL)
    }
    coordinator.apply(paused: isPaused, muted: isMuted, restartCount: restartCount)
  }

  static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
    webView.configuration.userContentController.removeScriptMessageHandler(forName: messageName)
    // An empty page stops the sound at once.
    webView.loadHTMLString("", baseURL: nil)
  }

  @MainActor
  final class Coordinator: NSObject, WKScriptMessageHandler {
    var onEvent: @MainActor (YouTubeStoryEvent) -> Void
    weak var webView: WKWebView?
    var loadedVideoID: String?

    private var isReady = false
    private var appliedPaused: Bool?
    private var appliedMuted: Bool?
    private var appliedRestart: Int?
    private var wanted = (paused: false, muted: false, restart: 0)

    init(onEvent: @escaping @MainActor (YouTubeStoryEvent) -> Void) {
      self.onEvent = onEvent
    }

    func reset() {
      isReady = false
      appliedPaused = nil
      appliedMuted = nil
      appliedRestart = nil
    }

    /// Sends the story's state to the page once its player is ready, and only what changed.
    func apply(paused: Bool, muted: Bool, restartCount: Int) {
      wanted = (paused, muted, restartCount)
      guard isReady, let webView else { return }
      if appliedRestart != restartCount {
        if appliedRestart != nil {
          webView.evaluateJavaScript("vinctusRestart()", completionHandler: nil)
        }
        appliedRestart = restartCount
      }
      if appliedMuted != muted {
        webView.evaluateJavaScript("vinctusMute(\(muted))", completionHandler: nil)
        appliedMuted = muted
      }
      if appliedPaused != paused {
        webView.evaluateJavaScript(paused ? "vinctusPause()" : "vinctusPlay()", completionHandler: nil)
        appliedPaused = paused
      }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
      if (message.body as? [String: Any])?["event"] as? String == "ready" {
        isReady = true
        apply(paused: wanted.paused, muted: wanted.muted, restartCount: wanted.restart)
        return
      }
      if let event = YouTubeStoryEvent.parse(message.body) {
        onEvent(event)
      }
    }
  }

  /// The player page. Only the characters of YouTube's video ids get into it.
  static func html(videoID: String, muted: Bool = false) -> String {
    let safeID = videoID.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
    guard !safeID.isEmpty else {
      return "<!doctype html><html><body style=\"margin:0;background:#000\"></body></html>"
    }
    return """
    <!doctype html><html><head>
    <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
    <style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#player{position:absolute;inset:0;width:100%;height:100%}</style>
    </head><body><div id="player"></div>
    <script>
    var player = null, timer = null;
    function send(message) { try { window.webkit.messageHandlers.\(messageName).postMessage(message); } catch (e) {} }
    function report() {
      if (!player || !player.getCurrentTime) return;
      send({ event: 'time', current: player.getCurrentTime() || 0, duration: player.getDuration() || 0 });
    }
    function onYouTubeIframeAPIReady() {
      player = new YT.Player('player', {
        host: 'https://www.youtube-nocookie.com',
        videoId: '\(safeID)',
        playerVars: { playsinline: 1, autoplay: 1, controls: 0, rel: 0, fs: 0, disablekb: 1, iv_load_policy: 3, mute: \(muted ? 1 : 0), origin: window.location.origin },
        events: {
          onReady: function () { send({ event: 'ready' }); player.playVideo(); },
          onStateChange: function (e) {
            clearInterval(timer);
            if (e.data === 1) { send({ event: 'playing' }); report(); timer = setInterval(report, 250); }
            else if (e.data === 0) { report(); send({ event: 'ended' }); }
          },
          onError: function () { send({ event: 'error' }); }
        }
      });
    }
    function vinctusPlay() { if (player && player.playVideo) player.playVideo(); }
    function vinctusPause() { if (player && player.pauseVideo) player.pauseVideo(); }
    function vinctusMute(on) { if (!player || !player.mute) return; if (on) { player.mute(); } else { player.unMute(); } }
    function vinctusRestart() { if (player && player.seekTo) { player.seekTo(0, true); player.playVideo(); } }
    setTimeout(function () { if (!player || !player.getPlayerState) send({ event: 'error' }); }, 15000);
    </script>
    <script src="https://www.youtube.com/iframe_api" onerror="send({ event: 'error' })"></script>
    </body></html>
    """
  }
}

/// The content controller keeps its handlers alive; this keeps the coordinator out of that cycle.
@MainActor
private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
  weak var target: WKScriptMessageHandler?

  init(_ target: WKScriptMessageHandler) {
    self.target = target
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    target?.userContentController(controller, didReceive: message)
  }
}
