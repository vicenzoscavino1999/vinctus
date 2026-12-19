import type { VercelRequest, VercelResponse } from '@vercel/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimitStore } from './lib/rateLimit.js';
import handler, { __resetYouTubeShortsCache, buildSearchTerms } from './youtube-shorts';

interface MockResponseResult {
  headers: Record<string, string>;
  payload: unknown;
  statusCode: number;
}

function createReq(options?: {
  ip?: string;
  method?: string;
  query?: Record<string, string>;
}): VercelRequest {
  const method = options?.method ?? 'GET';
  const query = options?.query ?? {};
  const ip = options?.ip ?? '127.0.0.1';
  return {
    headers: {
      'x-forwarded-for': ip,
    },
    method,
    query,
    socket: { remoteAddress: ip },
  } as unknown as VercelRequest;
}

function youtubeResponse(items: unknown[]): Response {
  return {
    json: vi.fn(async () => ({ items })),
    ok: true,
    status: 200,
    statusText: 'OK',
    text: vi.fn(async () => ''),
  } as unknown as Response;
}

function searchedParams(fetchMock: ReturnType<typeof vi.fn>, call: number): URLSearchParams {
  return new URL(String(fetchMock.mock.calls[call]?.[0])).searchParams;
}

function createRes(result: MockResponseResult): VercelResponse {
  const res = {
    json: vi.fn((payload: unknown) => {
      result.payload = payload;
      return res;
    }),
    setHeader: vi.fn((key: string, value: string) => {
      result.headers[key] = value;
      return res;
    }),
    status: vi.fn((statusCode: number) => {
      result.statusCode = statusCode;
      return res;
    }),
  };
  return res as unknown as VercelResponse;
}

function withPlaybackChecks(search: ReturnType<typeof vi.fn>) {
  const verify = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      items: [
        {
          id: 'dQw4w9WgXcQ',
          contentDetails: { duration: 'PT2M' },
          status: { embeddable: true, privacyStatus: 'public', uploadStatus: 'processed' },
        },
      ],
    }),
  }));
  vi.stubGlobal('fetch', (url: string, options: RequestInit) =>
    new URL(url).pathname.endsWith('/videos') ? verify() : search(url, options),
  );
  return verify;
}

describe('api/youtube-shorts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    __resetYouTubeShortsCache();
    resetRateLimitStore();
    process.env.YOUTUBE_API_KEY = 'youtube-shorts-test-key';
    process.env.YOUTUBE_SHORTS_CACHE_TTL_SECONDS = '259200';
    process.env.YOUTUBE_SHORTS_IP_MINUTE_LIMIT = '12';
    process.env.YOUTUBE_SHORTS_IP_DAY_LIMIT = '400';
    process.env.YOUTUBE_SHORTS_REGION_CODE = 'US';
  });

  it('rejects unsupported HTTP methods', async () => {
    const result: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(createReq({ method: 'POST' }), createRes(result));

    expect(result.statusCode).toBe(405);
    expect(result.payload).toEqual({ error: 'Method not allowed' });
  });

  it('requires API key', async () => {
    process.env.YOUTUBE_API_KEY = '';
    const result: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(createReq({ query: { q: 'shorts ciencia' } }), createRes(result));

    expect(result.statusCode).toBe(503);
    expect(result.payload).toEqual({ error: 'YouTube API key not configured' });
  });

  it('fetches shorts and caches repeated requests', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: vi.fn(async () => ({
        items: [
          {
            id: { videoId: 'dQw4w9WgXcQ' },
            snippet: {
              channelId: 'channel_1',
              channelTitle: 'Canal de prueba',
              description: 'Short de prueba',
              publishedAt: '2026-02-10T10:00:00Z',
              thumbnails: {
                high: { url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg' },
              },
              title: 'Short test',
            },
          },
        ],
      })),
      ok: true,
      status: 200,
      statusText: 'OK',
      text: vi.fn(async () => ''),
    } as unknown as Response);
    const verify = withPlaybackChecks(fetchMock);

    const firstResult: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(
      createReq({ query: { q: 'shorts tecnologia', limit: '20' } }),
      createRes(firstResult),
    );

    expect(firstResult.statusCode).toBe(200);
    expect(firstResult.headers['X-YouTube-Shorts-Cache']).toBe('MISS');
    expect(firstResult.payload).toEqual(
      expect.objectContaining({
        cached: false,
        limit: 20,
        query: 'shorts tecnologia',
      }),
    );
    expect((firstResult.payload as { items?: unknown[] }).items?.length).toBe(1);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const secondResult: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(
      createReq({ query: { q: 'shorts tecnologia', limit: '20' } }),
      createRes(secondResult),
    );

    expect(secondResult.statusCode).toBe(200);
    expect(secondResult.headers['X-YouTube-Shorts-Cache']).toBe('HIT');
    expect((secondResult.payload as { cached?: boolean }).cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('applies IP rate limiting', async () => {
    process.env.YOUTUBE_SHORTS_IP_MINUTE_LIMIT = '4';
    process.env.YOUTUBE_SHORTS_IP_DAY_LIMIT = '20';

    const fetchMock = vi.fn().mockResolvedValue({
      json: vi.fn(async () => ({
        items: [
          {
            id: { videoId: 'dQw4w9WgXcQ' },
            snippet: { title: 'Short test' },
          },
        ],
      })),
      ok: true,
      status: 200,
      statusText: 'OK',
      text: vi.fn(async () => ''),
    } as unknown as Response);
    withPlaybackChecks(fetchMock);

    const ip = '10.10.10.4';
    for (let index = 0; index < 4; index += 1) {
      const result: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
      await handler(createReq({ ip, query: { q: `shorts ${index + 1}` } }), createRes(result));
      expect(result.statusCode).toBe(200);
    }

    const blockedResult: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(createReq({ ip, query: { q: 'shorts extra' } }), createRes(blockedResult));
    expect(blockedResult.statusCode).toBe(429);
    expect(blockedResult.headers['Retry-After']).toBeTruthy();
    expect(blockedResult.payload).toEqual(
      expect.objectContaining({
        error: 'Rate limit exceeded',
      }),
    );
  });

  it('decodes HTML entities in shorts metadata and rejects non-integer limits', async () => {
    const invalidLimit: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(createReq({ query: { limit: '10abc', q: 'shorts' } }), createRes(invalidLimit));
    expect(invalidLimit.statusCode).toBe(400);

    const fetchMock = vi.fn().mockResolvedValue({
      json: vi.fn(async () => ({
        items: [
          {
            id: { videoId: 'dQw4w9WgXcQ' },
            snippet: {
              channelTitle: 'Ciencia &amp; Arte',
              description: 'Resumen &quot;breve&quot; &#9999999;',
              title: 'Física &amp; &#39;Cuántica&#39;',
            },
          },
        ],
      })),
      ok: true,
      status: 200,
      statusText: 'OK',
      text: vi.fn(async () => ''),
    } as unknown as Response);
    withPlaybackChecks(fetchMock);

    const result: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(createReq({ query: { limit: '5', q: 'shorts fisica' } }), createRes(result));

    expect(result.statusCode).toBe(200);
    expect(result.payload).toEqual(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            channelTitle: 'Ciencia & Arte',
            description: 'Resumen "breve"',
            title: "Física & 'Cuántica'",
          }),
        ],
      }),
    );
  });

  it('turns the list of topics into alternatives, because YouTube requires every word', () => {
    expect(buildSearchTerms('shorts ciencia tecnologia musica historia naturaleza filosofia')).toBe(
      'ciencia|tecnologia|musica|historia|naturaleza|filosofia',
    );
    expect(buildSearchTerms('Shorts Ciencia ciencia #shorts')).toBe('ciencia');
    expect(buildSearchTerms('shorts')).toBe('#shorts');
    expect(buildSearchTerms('gatos|perros')).toBe('gatos|perros');
    expect(buildSearchTerms('ciencia -politica')).toBe('ciencia -politica');
    expect(buildSearchTerms('a b c d e f g h i j').split('|')).toHaveLength(8);
  });

  it('searches the topics as alternatives, by relevance and in Spanish', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        youtubeResponse([{ id: { videoId: 'dQw4w9WgXcQ' }, snippet: { title: 'Short' } }]),
      );
    withPlaybackChecks(fetchMock);

    const result: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(createReq({ query: { q: 'shorts ciencia historia' } }), createRes(result));

    expect(result.statusCode).toBe(200);
    const params = searchedParams(fetchMock, 0);
    expect(params.get('q')).toBe('ciencia|historia');
    expect(params.get('order')).toBe('relevance');
    expect(params.get('relevanceLanguage')).toBe('es');
    expect(params.get('videoDuration')).toBe('short');
    expect(params.get('safeSearch')).toBe('strict');
    expect(params.get('videoSyndicated')).toBe('true');
    expect(result.payload).toEqual(expect.objectContaining({ query: 'shorts ciencia historia' }));
  });

  it('falls back to any short when the topics find nothing', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(youtubeResponse([]))
      .mockResolvedValueOnce(
        youtubeResponse([{ id: { videoId: 'dQw4w9WgXcQ' }, snippet: { title: 'Short' } }]),
      );
    withPlaybackChecks(fetchMock);

    const result: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(createReq({ query: { q: 'shorts ciencia' } }), createRes(result));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(searchedParams(fetchMock, 1).get('q')).toBe('#shorts');
    expect((result.payload as { items?: unknown[] }).items).toHaveLength(1);
    expect((result.payload as { ttlSeconds?: number }).ttlSeconds).toBe(3600);
  });

  it('keeps an empty answer only a few minutes', async () => {
    const fetchMock = vi.fn().mockResolvedValue(youtubeResponse([]));
    withPlaybackChecks(fetchMock);
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);

    const first: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(createReq({ query: { q: 'shorts ciencia' } }), createRes(first));
    expect(first.statusCode).toBe(200);
    expect((first.payload as { items?: unknown[] }).items).toEqual([]);
    expect((first.payload as { ttlSeconds?: number }).ttlSeconds).toBe(600);
    expect(first.headers['Cache-Control']).toContain('s-maxage=600');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const soon: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(createReq({ query: { q: 'shorts ciencia' } }), createRes(soon));
    expect(soon.headers['X-YouTube-Shorts-Cache']).toBe('HIT');

    clock.mockReturnValue(start + 11 * 60 * 1000);
    const later: MockResponseResult = { headers: {}, payload: null, statusCode: 200 };
    await handler(createReq({ query: { q: 'shorts ciencia' } }), createRes(later));
    expect(later.headers['X-YouTube-Shorts-Cache']).toBe('MISS');
    expect(fetchMock).toHaveBeenCalledTimes(4);
    clock.mockRestore();
  });
});
