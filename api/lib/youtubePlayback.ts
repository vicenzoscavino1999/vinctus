type VideoDetails = {
  id?: string;
  status?: { embeddable?: boolean; privacyStatus?: string; uploadStatus?: string };
  contentDetails?: {
    duration?: string;
    contentRating?: { ytRating?: string };
    regionRestriction?: { allowed?: string[]; blocked?: string[] };
  };
};

// All viewers share a cache. Only recommend videos without geographic restrictions.
// Search returns up to 50 IDs, so one videos.list call verifies the entire page.
export async function verifyPlayback<T extends { videoId: string }>(
  items: T[],
  apiKey: string,
  signal: AbortSignal,
): Promise<(T & { verifiedForPlayback: true })[]> {
  if (!items.length) return [];
  const params = new URLSearchParams({
    part: 'status,contentDetails',
    fields:
      'items(id,status(privacyStatus,embeddable,uploadStatus),contentDetails(duration,contentRating(ytRating),regionRestriction))',
    id: [...new Set(items.map((item) => item.videoId))].join(','),
  });
  const result = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params}`, {
    headers: { 'X-Goog-Api-Key': apiKey, Accept: 'application/json' },
    signal,
  });
  if (!result.ok) throw new Error('Could not verify playback');
  const data: { items?: VideoDetails[] } = await result.json();
  if (!Array.isArray(data.items)) throw new Error('Invalid playback metadata');
  const eligible = new Set<string>();
  for (const { id, status, contentDetails } of data.items) {
    if (
      !id ||
      status?.privacyStatus !== 'public' ||
      status.uploadStatus !== 'processed' ||
      status.embeddable !== true ||
      !contentDetails?.duration ||
      contentDetails.contentRating?.ytRating
    )
      continue;
    const limits = contentDetails.regionRestriction;
    if (
      limits &&
      (limits.allowed !== undefined || !Array.isArray(limits.blocked) || limits.blocked.length)
    )
      continue;
    eligible.add(id);
  }
  return items
    .filter((item) => eligible.has(item.videoId))
    .map((item) => ({ ...item, verifiedForPlayback: true }));
}
