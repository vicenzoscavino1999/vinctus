import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyPlayback } from './youtubePlayback';

describe('YouTube public recommendations', () => {
  afterEach(() => vi.unstubAllGlobals());
  const status = { privacyStatus: 'public', uploadStatus: 'processed', embeddable: true };
  const details = { duration: 'PT90S' };
  const signal = new AbortController().signal;
  it('confirms a whole page in one request and omits restricted, private, missing and incomplete entries', async () => {
    const rows = [
      { status, contentDetails: details },
      { status, contentDetails: { ...details, contentRating: { ytRating: 'ytAgeRestricted' } } },
      { status, contentDetails: { ...details, regionRestriction: { allowed: ['PE'] } } },
      { status, contentDetails: { ...details, regionRestriction: { blocked: ['RU'] } } },
      { status: { ...status, embeddable: false }, contentDetails: details },
      { status: { ...status, privacyStatus: 'private' }, contentDetails: details },
      { status: { ...status, uploadStatus: 'deleted' }, contentDetails: details },
      { status },
      { status, contentDetails: { ...details, regionRestriction: { blocked: [] } } },
    ].map((row, i) => ({ ...row, id: String(i) }));
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: rows }) });
    vi.stubGlobal('fetch', fetchMock);
    const page = ['8', '0', 'missing', '1', '2', '3', '4', '5', '6', '7'].map((videoId) => ({
      videoId,
    }));
    const actual = await verifyPlayback(page, 'test-key', signal);
    expect(actual).toEqual([
      { videoId: '8', verifiedForPlayback: true },
      { videoId: '0', verifiedForPlayback: true },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).not.toContain('test-key');
  });
  it('never returns unchecked videos if verification fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
    expect(await verifyPlayback([], 'key', signal)).toEqual([]);
    await expect(verifyPlayback([{ videoId: 'v' }], 'key', signal)).rejects.toThrow();
    await expect(verifyPlayback([{ videoId: 'v' }], 'key', signal)).rejects.toThrow();
  });
});
