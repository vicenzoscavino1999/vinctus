import Foundation

// Screenshot builds only (see App/DemoData.swift).

#if SCREENSHOTS
import UIKit

struct SampleStoriesRepo: StoriesRepo {
  func fetchStoryGroups() async throws -> [StoryGroup] {
    let now = Date()
    let people = [("u2", "Mateo Rojas"), ("u3", "Valentina Cruz"), ("u4", "Diego Salazar"), ("u5", "Camila Torres")]
    var stories = people.enumerated().map { index, owner in
      photoStory(id: "s\(index)", owner: owner, picture: index, minutesAgo: Double(index + 1) * 60, now: now)
    }
    // Mateo has two, so the bar at the top of the viewer shows more than one line.
    stories.append(photoStory(id: "s0b", owner: people[0], picture: 4, minutesAgo: 20, now: now))
    // Yours, for "Tu historia".
    stories.append(photoStory(id: "mine", owner: (AppRepos.demoUserID, "Tú"), picture: 5, minutesAgo: 95, now: now))

    let shorts = YouTubeShorts.stories(
      from: YouTubeShorts.fallbackVideoIDs.prefix(6).map {
        YouTubeShorts.Video(videoID: $0, channelTitle: nil, thumbnailURL: nil)
      },
      now: now
    )
    return StoryGroup.make(from: stories + shorts, currentUID: AppRepos.demoUserID)
  }

  func publishImageStory(jpegData: Data) async throws {}
  func deleteStory(_ story: Story) async throws {}

  private func photoStory(id: String, owner: (String, String), picture: Int, minutesAgo: Double, now: Date) -> Story {
    let created = now.addingTimeInterval(-minutesAgo * 60)
    return Story(
      id: id, ownerID: owner.0, ownerName: owner.1, ownerPhotoURL: nil, mediaType: .image,
      mediaURL: Self.pictureURL(picture).absoluteString, mediaPath: "",
      createdAt: created, expiresAt: created.addingTimeInterval(FirebaseStoriesRepo.storyDuration)
    )
  }

  /// A painted landscape saved as a file, so the screenshots show a photo without the network.
  static func pictureURL(_ index: Int) -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("sample-story-\(index).jpg")
    if FileManager.default.fileExists(atPath: url.path) { return url }
    let palettes: [[UIColor]] = [
      [UIColor(red: 0.98, green: 0.62, blue: 0.33, alpha: 1), UIColor(red: 0.55, green: 0.22, blue: 0.45, alpha: 1)],
      [UIColor(red: 0.30, green: 0.66, blue: 0.86, alpha: 1), UIColor(red: 0.08, green: 0.20, blue: 0.42, alpha: 1)],
      [UIColor(red: 0.55, green: 0.80, blue: 0.55, alpha: 1), UIColor(red: 0.10, green: 0.32, blue: 0.25, alpha: 1)],
      [UIColor(red: 0.95, green: 0.80, blue: 0.45, alpha: 1), UIColor(red: 0.62, green: 0.30, blue: 0.16, alpha: 1)],
      [UIColor(red: 0.72, green: 0.62, blue: 0.95, alpha: 1), UIColor(red: 0.20, green: 0.14, blue: 0.40, alpha: 1)],
      [UIColor(red: 0.96, green: 0.70, blue: 0.62, alpha: 1), UIColor(red: 0.30, green: 0.18, blue: 0.30, alpha: 1)],
    ]
    let size = CGSize(width: 720, height: 1280)
    let image = UIGraphicsImageRenderer(size: size).image { context in
      let cg = context.cgContext
      let colors = palettes[index % palettes.count].map(\.cgColor) as CFArray
      if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) {
        cg.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: size.height), options: [])
      }
      UIColor.white.withAlphaComponent(0.85).setFill()
      cg.fillEllipse(in: CGRect(x: 430 - CGFloat(index * 40), y: 330, width: 170, height: 170))
      for (layer, alpha) in [(0, 0.22), (1, 0.38)] {
        UIColor.black.withAlphaComponent(alpha).setFill()
        let top = 820 + CGFloat(layer) * 150
        let hill = UIBezierPath()
        hill.move(to: CGPoint(x: 0, y: top + 40))
        hill.addQuadCurve(to: CGPoint(x: size.width, y: top), controlPoint: CGPoint(x: 260 + CGFloat(layer) * 180, y: top - 170))
        hill.addLine(to: CGPoint(x: size.width, y: size.height))
        hill.addLine(to: CGPoint(x: 0, y: size.height))
        hill.close()
        hill.fill()
      }
    }
    try? image.jpegData(compressionQuality: 0.85)?.write(to: url)
    return url
  }
}
#endif
