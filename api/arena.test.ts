import type { VercelRequest, VercelResponse } from '@vercel/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from './arena';
import { checkRateLimit, refundRateLimit } from '../functions/src/arena/rateLimit.js';

const { verify, get, create, update, batch } = vi.hoisted(() => ({
  verify: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  batch: { set: vi.fn(), update: vi.fn(), commit: vi.fn() },
}));
vi.mock('./lib/firebaseAdmin.js', () => ({
  getAuth: () => ({ verifyIdToken: verify }),
  getDb: () => ({
    doc: () => ({ get }),
    collection: () => ({
      doc: (id: string) => ({ id, create, update, collection: () => ({ doc: () => ({}) }) }),
    }),
    batch: () => batch,
  }),
}));
vi.mock('../functions/src/arena/rateLimit.js', () => ({
  checkRateLimit: vi.fn(),
  refundRateLimit: vi.fn(),
}));
const request = {
  topic: '¿Cómo mejorar la educación?',
  personaA: 'scientist',
  personaB: 'philosopher',
  clientDebateId: 'example_17',
  visibility: 'private',
};
const run = async (body: object = request, authorization = 'Bearer example') => {
  const req = { method: 'POST', headers: { authorization }, body } as VercelRequest;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await handler(req, res as unknown as VercelResponse);
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
};
const profile = (consentSource: string) => ({
  data: () => ({ settings: { ai: { consentSource, consentGranted: true } } }),
});
describe('Terra Arena', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('OPENAI_API_KEY', 'test');
    vi.stubEnv('OPENAI_MODEL', '');
    verify.mockResolvedValue({ uid: 'qa' });
    get.mockResolvedValue(profile('v2:ai_chat'));
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 9,
      dayKey: 'today',
      resetAt: '',
    });
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('stores all six turns and the verdict atomically from one high-reasoning request', async () => {
    const result = {
      turns: ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'],
      summary: 'Resumen',
      verdict: { winner: 'draw', reason: 'Empate' },
    };
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        status: 'completed',
        output: [
          { type: 'reasoning' },
          { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(result) }] },
        ],
      }),
    );
    const reply = await run();
    expect(reply).toMatchObject({
      status: 200,
      body: {
        debateId: 'example_17',
        remaining: 9,
        summary: result.summary,
        verdict: result.verdict,
      },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const init = vi.mocked(fetch).mock.calls[0][1];
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'gpt-6.1-terra',
      reasoning: { effort: 'high' },
      store: false,
      text: { format: { strict: true, type: 'json_schema' } },
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ visibility: 'private', createdBy: 'qa', status: 'running' }),
    );
    expect(batch.set.mock.calls.map(([, turn]) => turn.speaker)).toEqual([
      'A',
      'B',
      'A',
      'B',
      'A',
      'B',
    ]);
    expect(batch.set.mock.calls.map(([, turn]) => turn.idx)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(batch.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'done', verdict: result.verdict }),
    );
    expect(batch.commit).toHaveBeenCalledOnce();
    expect(refundRateLimit).not.toHaveBeenCalled();
  });
  it('blocks anonymous and legacy users before any reservation or provider request', async () => {
    expect((await run(request, '')).status).toBe(401);
    get.mockResolvedValue(profile('arena'));
    expect((await run()).status).toBe(403);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    { personaB: 'scientist' },
    { personaA: 'constructor' },
    { clientDebateId: 'foo/bar' },
    { topic: 'ab' },
  ])('rejects invalid input %o', async (change) => {
    expect((await run({ ...request, ...change })).status).toBe(400);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('honors the existing daily limit', async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      dayKey: 'today',
      resetAt: '',
    });
    expect((await run()).status).toBe(429);
    expect(create).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('refunds a duplicate without overwriting another debate', async () => {
    create.mockRejectedValueOnce({ code: 6 });
    expect((await run()).status).toBe(409);
    expect(refundRateLimit).toHaveBeenCalledWith('qa', 'today');
    expect(update).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('refunds incomplete results and publishes no turns', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ status: 'incomplete' }));
    expect((await run()).status).toBe(502);
    expect(refundRateLimit).toHaveBeenCalledWith('qa', 'today');
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
    expect(batch.commit).not.toHaveBeenCalled();
  });
});
