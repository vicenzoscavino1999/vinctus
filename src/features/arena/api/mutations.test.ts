import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDebate,
  likeArenaDebateWithSync,
  saveArenaDebateWithSync,
  unlikeArenaDebateWithSync,
  unsaveArenaDebateWithSync,
} from '@/features/arena/api/mutations';

vi.mock('@/shared/lib/firebase', () => ({
  auth: { currentUser: { getIdToken: async () => 'token' } },
}));

vi.mock('@/shared/lib/firestore', () => ({
  likeArenaDebateWithSync: vi.fn(),
  saveArenaDebateWithSync: vi.fn(),
  unlikeArenaDebateWithSync: vi.fn(),
  unsaveArenaDebateWithSync: vi.fn(),
}));

const firestore = await import('@/shared/lib/firestore');

describe('arena api mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('posts the selected personas, visibility and client id with the Firebase token', async () => {
    const result = {
      success: true,
      debateId: 'debate_1',
      summary: 'Resumen',
      verdict: { winner: 'A', reason: 'x' },
      remaining: 9,
    };
    const fetchMock = vi.fn().mockResolvedValue(Response.json(result));
    vi.stubGlobal('fetch', fetchMock);
    const data = {
      topic: 'Un tema',
      personaA: 'scientist',
      personaB: 'philosopher',
      clientDebateId: 'debate_1',
      visibility: 'private' as const,
    };
    await expect(createDebate(data)).resolves.toEqual(result);
    expect(fetchMock).toHaveBeenCalledWith('/api/arena', {
      method: 'POST',
      headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  });
  it.each([400, 401, 403, 409, 429, 502])(
    'shows the server message for status %i',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(Response.json({ error: 'Mensaje de Arena' }, { status })),
      );
      await expect(createDebate({ topic: 'Tema', personaA: 'a', personaB: 'b' })).rejects.toThrow(
        'Mensaje de Arena',
      );
    },
  );
  it('handles a timeout without JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Timeout', { status: 504 })));
    await expect(createDebate({ topic: 'Tema', personaA: 'a', personaB: 'b' })).rejects.toThrow(
      'No se pudo generar',
    );
  });

  it('sanitizes and forwards saveArenaDebate payload', async () => {
    vi.mocked(firestore.saveArenaDebateWithSync).mockResolvedValueOnce();
    const longSummary = ` ${'a'.repeat(3200)} `;

    await expect(
      saveArenaDebateWithSync(
        {
          debateId: ' debate_1 ',
          topic: ` ${'t'.repeat(300)} `,
          personaA: ` ${'A'.repeat(120)} `,
          personaB: ` ${'B'.repeat(120)} `,
          summary: longSummary,
          verdictWinner: 'invalid' as never,
        },
        ' user_1 ',
      ),
    ).resolves.toBeUndefined();

    expect(firestore.saveArenaDebateWithSync).toHaveBeenCalledWith(
      {
        debateId: 'debate_1',
        topic: 't'.repeat(240),
        personaA: 'A'.repeat(80),
        personaB: 'B'.repeat(80),
        summary: 'a'.repeat(3000),
        verdictWinner: null,
      },
      'user_1',
    );
  });

  it('rejects saveArenaDebateWithSync when required fields are incomplete', async () => {
    await expect(
      saveArenaDebateWithSync(
        {
          debateId: 'debate_1',
          topic: '',
          personaA: 'A',
          personaB: 'B',
        },
        'user_1',
      ),
    ).rejects.toThrow('No se pudo guardar el debate por datos incompletos.');
    expect(firestore.saveArenaDebateWithSync).not.toHaveBeenCalled();
  });

  it('validates debate id + uid for unsave/like/unlike mutations', async () => {
    await expect(unsaveArenaDebateWithSync(' ', 'user_1')).rejects.toThrow(
      'No se pudo actualizar el guardado del debate.',
    );
    await expect(likeArenaDebateWithSync('debate_1', ' ')).rejects.toThrow(
      'No se pudo registrar el like del debate.',
    );
    await expect(unlikeArenaDebateWithSync(' ', 'user_1')).rejects.toThrow(
      'No se pudo actualizar el like del debate.',
    );
  });

  it('forwards unsave/like/unlike mutations with sanitized ids', async () => {
    vi.mocked(firestore.unsaveArenaDebateWithSync).mockResolvedValueOnce();
    vi.mocked(firestore.likeArenaDebateWithSync).mockResolvedValueOnce();
    vi.mocked(firestore.unlikeArenaDebateWithSync).mockResolvedValueOnce();

    await expect(unsaveArenaDebateWithSync(' debate_1 ', ' user_1 ')).resolves.toBeUndefined();
    await expect(likeArenaDebateWithSync(' debate_1 ', ' user_1 ')).resolves.toBeUndefined();
    await expect(unlikeArenaDebateWithSync(' debate_1 ', ' user_1 ')).resolves.toBeUndefined();

    expect(firestore.unsaveArenaDebateWithSync).toHaveBeenCalledWith('debate_1', 'user_1');
    expect(firestore.likeArenaDebateWithSync).toHaveBeenCalledWith('debate_1', 'user_1');
    expect(firestore.unlikeArenaDebateWithSync).toHaveBeenCalledWith('debate_1', 'user_1');
  });
});
