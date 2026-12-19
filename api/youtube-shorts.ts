import { verifyPlayback } from './lib/youtubePlayback.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { checkRateLimit } from './lib/rateLimit.js';

interface YouTubeShortsApiItem {
  id?: {
    videoId?: string;
  };
  snippet?: {
    channelId?: string;
    channelTitle?: string;
    description?: string;
    liveBroadcastContent?: string;
    publishedAt?: string;
    thumbnails?: {
      default?: { url?: string };
      high?: { url?: string };
      medium?: { url?: string };
    };
    title?: string;
  };
}

interface YouTubeShortsApiResponse {
  items?: YouTubeShortsApiItem[];
}

type YouTubeShortsItem = {
  channelId: string | null;
  channelTitle: string | null;
  description: string | null;
  embedUrl: string;
  liveBroadcastContent: string | null;
  publishedAt: string | null;
  thumbnailUrl: string | null;
  title: string;
  videoId: string;
  watchUrl: string;
};

type YouTubeShortsPayload = {
  cached: boolean;
  fetchedAt: string;
  items: YouTubeShortsItem[];
  limit: number;
  query: string;
  ttlSeconds: number;
};

type CacheEntry = {
  expiresAt: number;
  payload: Omit<YouTubeShortsPayload, 'cached'>;
};

const SHORTS_CACHE = new Map<string, CacheEntry>();
const SHORTS_CACHE_MAX_ENTRIES = 120;
const DEFAULT_CACHE_TTL_SECONDS = 60 * 60;
const DEFAULT_QUERY = 'shorts ciencia tecnologia musica historia naturaleza filosofia';
// Search when the topics find nothing.
const FALLBACK_SEARCH_TERMS = '#shorts';
const MAX_SEARCH_TERMS = 8;
// An empty list is kept only a few minutes, so one bad answer doesn't empty the stories for days.
const EMPTY_RESULT_TTL_SECONDS = 10 * 60;
const DEFAULT_RELEVANCE_LANGUAGE = 'es';
const REQUEST_TIMEOUT_MS = 8000;
const DEFAULT_RATE_LIMITS = {
  day: 400,
  minute: 12,
};
const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

class RequestError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'RequestError';
    this.status = status;
  }
}

function getHeaderValue(value: string | string[] | undefined): string | null {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.length > 0) return value[0] ?? null;
  return null;
}

function parseNumberEnv(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => {
      const parsed = Number.parseInt(code, 10);
      return Number.isFinite(parsed) && parsed > 0 && parsed <= 0x10ffff
        ? String.fromCodePoint(parsed)
        : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const parsed = Number.parseInt(hex, 16);
      return Number.isFinite(parsed) && parsed > 0 && parsed <= 0x10ffff
        ? String.fromCodePoint(parsed)
        : '';
    })
    .replace(/&amp;/g, '&');
}

function normalizeString(value: string | undefined): string | null {
  if (!value) return null;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

function normalizeDecodedString(value: string | undefined): string | null {
  if (!value) return null;
  const decoded = decodeHtmlEntities(value).trim();
  return decoded.length > 0 ? decoded : null;
}

function normalizeQuery(rawQuery: string | null): string {
  if (!rawQuery) return DEFAULT_QUERY;
  const normalized = rawQuery.trim().replace(/\s+/g, ' ');
  if (!normalized) return DEFAULT_QUERY;
  if (normalized.length > 180) {
    throw new RequestError('"q" is too long (max 180 chars)', 400);
  }
  return normalized;
}

/**
 * The words of `q` are a list of topics. YouTube search requires all the words of a query, so
 * "shorts ciencia tecnologia musica" finds nothing; the topics become alternatives instead
 * ("ciencia|tecnologia|musica"). "shorts" is left out because `videoDuration=short` already asks
 * for short videos. A query that already uses YouTube's operators (|, - or quotes) is kept.
 */
export function buildSearchTerms(query: string): string {
  if (/[|"]/.test(query) || /(^|\s)-\S/.test(query)) return query;
  const topics = query
    .split(' ')
    .map((word) => word.trim().toLowerCase())
    .filter((word) => word.length > 0 && !/^#?shorts?$/.test(word));
  const unique = [...new Set(topics)].slice(0, MAX_SEARCH_TERMS);
  return unique.length > 0 ? unique.join('|') : FALLBACK_SEARCH_TERMS;
}

function parseLimit(rawLimit: string | null): number {
  if (!rawLimit) return 40;
  const trimmed = rawLimit.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new RequestError('Invalid "limit"', 400);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed)) {
    throw new RequestError('Invalid "limit"', 400);
  }
  if (parsed < 1 || parsed > 50) {
    throw new RequestError('"limit" must be between 1 and 50', 400);
  }
  return parsed;
}

function getRateLimitConfig() {
  return {
    day: parseNumberEnv(
      process.env.YOUTUBE_SHORTS_IP_DAY_LIMIT,
      DEFAULT_RATE_LIMITS.day,
      60,
      40_000,
    ),
    minute: parseNumberEnv(
      process.env.YOUTUBE_SHORTS_IP_MINUTE_LIMIT,
      DEFAULT_RATE_LIMITS.minute,
      4,
      8_000,
    ),
  };
}

function getCacheTtlSeconds(): number {
  return parseNumberEnv(
    process.env.YOUTUBE_SHORTS_CACHE_TTL_SECONDS,
    DEFAULT_CACHE_TTL_SECONDS,
    120,
    3600,
  );
}

function getRegionCode(): string {
  return (
    normalizeString(process.env.YOUTUBE_SHORTS_REGION_CODE)?.toUpperCase() ||
    normalizeString(process.env.YOUTUBE_SEARCH_REGION_CODE)?.toUpperCase() ||
    'US'
  );
}

function getRelevanceLanguage(): string {
  return (
    normalizeString(process.env.YOUTUBE_SHORTS_LANGUAGE)?.toLowerCase() ||
    DEFAULT_RELEVANCE_LANGUAGE
  );
}

function getClientIp(req: VercelRequest): string {
  const forwarded = getHeaderValue(req.headers['x-forwarded-for']);
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const remote = req.socket?.remoteAddress?.trim();
  return remote || 'unknown';
}

function buildCacheControl(ttlSeconds: number): string {
  const sMaxAge = Math.max(120, Math.min(ttlSeconds, 1800));
  const staleSeconds = Math.max(sMaxAge, Math.min(ttlSeconds * 2, 7200));
  return `public, max-age=0, s-maxage=${sMaxAge}, stale-while-revalidate=${staleSeconds}`;
}

function pruneCache(): void {
  const now = Date.now();
  for (const [key, entry] of SHORTS_CACHE.entries()) {
    if (entry.expiresAt <= now) {
      SHORTS_CACHE.delete(key);
    }
  }
  if (SHORTS_CACHE.size <= SHORTS_CACHE_MAX_ENTRIES) return;

  const keys = [...SHORTS_CACHE.keys()];
  const extra = SHORTS_CACHE.size - SHORTS_CACHE_MAX_ENTRIES;
  for (let index = 0; index < extra; index += 1) {
    const key = keys[index];
    if (key) SHORTS_CACHE.delete(key);
  }
}

function getThumbnailUrl(item: YouTubeShortsApiItem): string | null {
  return (
    item.snippet?.thumbnails?.high?.url ||
    item.snippet?.thumbnails?.medium?.url ||
    item.snippet?.thumbnails?.default?.url ||
    null
  );
}

function mapShortItems(items: YouTubeShortsApiItem[]): YouTubeShortsItem[] {
  return items
    .map((item) => {
      const videoId = normalizeString(item.id?.videoId);
      if (!videoId || !VIDEO_ID_REGEX.test(videoId)) return null;
      const title = normalizeDecodedString(item.snippet?.title);
      if (!title) return null;
      return {
        channelId: normalizeString(item.snippet?.channelId),
        channelTitle: normalizeDecodedString(item.snippet?.channelTitle),
        description: normalizeDecodedString(item.snippet?.description),
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
        liveBroadcastContent: normalizeString(item.snippet?.liveBroadcastContent),
        publishedAt: normalizeString(item.snippet?.publishedAt),
        thumbnailUrl: getThumbnailUrl(item),
        title,
        videoId,
        watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
      } satisfies YouTubeShortsItem;
    })
    .filter((item): item is YouTubeShortsItem => item !== null);
}

async function searchShorts(params: {
  apiKey: string;
  limit: number;
  regionCode: string;
  searchTerms: string;
}): Promise<YouTubeShortsItem[]> {
  const searchParams = new URLSearchParams({
    key: params.apiKey,
    maxResults: String(params.limit),
    order: 'relevance',
    part: 'snippet',
    q: params.searchTerms,
    regionCode: params.regionCode,
    relevanceLanguage: getRelevanceLanguage(),
    safeSearch: 'strict',
    type: 'video',
    videoDuration: 'short',
    videoEmbeddable: 'true',
    videoSyndicated: 'true',
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`,
      {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      if (response.status === 403) {
        throw new RequestError(`YouTube Shorts API rejected request (403). Verify key/quota.`, 502);
      }
      throw new RequestError(`YouTube Shorts API error (${response.status})`, 502);
    }

    const payload = (await response.json().catch(() => null)) as YouTubeShortsApiResponse | null;
    const rawItems = Array.isArray(payload?.items) ? payload.items : [];
    return await verifyPlayback(mapShortItems(rawItems), params.apiKey, controller.signal);
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') {
      throw new RequestError('YouTube Shorts API timeout', 504);
    }
    if (error instanceof RequestError) throw error;
    throw new RequestError('Failed to fetch YouTube Shorts', 502);
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchShortsData(params: {
  apiKey: string;
  limit: number;
  query: string;
  regionCode: string;
}): Promise<Omit<YouTubeShortsPayload, 'cached' | 'ttlSeconds'>> {
  const searchTerms = buildSearchTerms(params.query);
  let items = await searchShorts({ ...params, searchTerms });
  if (items.length === 0 && searchTerms !== FALLBACK_SEARCH_TERMS) {
    items = await searchShorts({ ...params, searchTerms: FALLBACK_SEARCH_TERMS });
  }
  return {
    fetchedAt: new Date().toISOString(),
    items,
    limit: params.limit,
    query: params.query,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rateLimits = getRateLimitConfig();
  const ip = getClientIp(req);
  const rateLimit = checkRateLimit(ip, {
    dayLimit: rateLimits.day,
    keyPrefix: 'youtube-shorts-ip',
    minuteLimit: rateLimits.minute,
  });
  if (!rateLimit.allowed) {
    res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
    return res.status(429).json({
      error: 'Rate limit exceeded',
      retryAfterSeconds: rateLimit.retryAfterSeconds,
    });
  }

  const apiKey = (process.env.YOUTUBE_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(503).json({ error: 'YouTube API key not configured' });
  }

  try {
    const query = normalizeQuery(getHeaderValue(req.query.q as string | string[] | undefined));
    const limit = parseLimit(getHeaderValue(req.query.limit as string | string[] | undefined));
    const regionCode = getRegionCode();
    const ttlSeconds = getCacheTtlSeconds();
    const cacheKey = ['youtube-shorts', query.toLowerCase(), String(limit), regionCode].join(':');
    const now = Date.now();
    const cachedEntry = SHORTS_CACHE.get(cacheKey);

    if (cachedEntry && cachedEntry.expiresAt > now) {
      res.setHeader('Cache-Control', buildCacheControl(cachedEntry.payload.ttlSeconds));
      res.setHeader('X-YouTube-Shorts-Cache', 'HIT');
      return res.status(200).json({
        ...cachedEntry.payload,
        cached: true,
      } satisfies YouTubeShortsPayload);
    }

    const fetched = await fetchShortsData({
      apiKey,
      limit,
      query,
      regionCode,
    });
    const entryTtlSeconds =
      fetched.items.length > 0 ? ttlSeconds : Math.min(ttlSeconds, EMPTY_RESULT_TTL_SECONDS);
    const payload: Omit<YouTubeShortsPayload, 'cached'> = {
      ...fetched,
      ttlSeconds: entryTtlSeconds,
    };
    SHORTS_CACHE.set(cacheKey, {
      expiresAt: now + entryTtlSeconds * 1000,
      payload,
    });
    pruneCache();

    res.setHeader('Cache-Control', buildCacheControl(entryTtlSeconds));
    res.setHeader('X-YouTube-Shorts-Cache', 'MISS');
    return res.status(200).json({
      ...payload,
      cached: false,
    } satisfies YouTubeShortsPayload);
  } catch (error) {
    const requestError =
      error instanceof RequestError ? error : new RequestError('Internal error', 500);
    return res.status(requestError.status).json({ error: requestError.message });
  }
}

export function __resetYouTubeShortsCache() {
  SHORTS_CACHE.clear();
}
