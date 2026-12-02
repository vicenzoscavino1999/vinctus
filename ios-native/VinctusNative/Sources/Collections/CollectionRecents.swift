import FirebaseFirestore
import Foundation

/// A saved item with the folder it is in, for "Recientes" (the web's `getRecentCollectionItems`).
struct RecentCollectionItem: Identifiable, Hashable {
  let item: CollectionItem
  let collectionID: String
  let collectionName: String

  var id: String { "\(collectionID)_\(item.id)" }
}

extension CollectionsRepo {
  func fetchRecentItems(limit: Int) async throws -> [RecentCollectionItem] {
    let folders = try await fetchCollections()
    var recents: [RecentCollectionItem] = []
    for folder in folders {
      guard let items = try? await fetchItems(collectionID: folder.id) else { continue }
      recents += items.sorted { $0.createdAt > $1.createdAt }.prefix(limit).map {
        RecentCollectionItem(item: $0, collectionID: folder.id, collectionName: folder.name)
      }
    }
    return Array(recents.sorted { $0.item.createdAt > $1.item.createdAt }.prefix(limit))
  }
}

extension FirebaseCollectionsRepo {
  func fetchRecentItems(limit: Int) async throws -> [RecentCollectionItem] {
    let safeLimit = max(1, min(limit, 12))
    let folders = try await fetchCollections()
    let batchSize = 12
    var recents: [RecentCollectionItem] = []
    for start in stride(from: 0, to: folders.count, by: batchSize) {
      try Task.checkCancellation()
      let batch = folders[start..<min(start + batchSize, folders.count)]
      await withTaskGroup(of: [RecentCollectionItem].self) { group in
        for folder in batch {
          group.addTask {
            let items = (try? await self.newestItems(collectionID: folder.id, limit: safeLimit)) ?? []
            return items.map { RecentCollectionItem(item: $0, collectionID: folder.id, collectionName: folder.name) }
          }
        }
        for await items in group { recents += items }
      }
      recents = Array(recents.sorted { $0.item.createdAt > $1.item.createdAt }.prefix(safeLimit))
    }
    return recents
  }
}
