import { beforeEach, describe, expect, it, vi } from 'vitest';

let rows: Array<{ id: string; data: Record<string, unknown> }> = [];
const limitMock = vi.fn((count: number) => ({ count }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  endAt: vi.fn(),
  getDocs: vi.fn(async () => ({
    size: rows.length,
    docs: rows.map((row) => ({ id: row.id, data: () => row.data })),
  })),
  limit: (count: number) => limitMock(count),
  orderBy: vi.fn(),
  query: vi.fn(),
  startAt: vi.fn(),
}));

vi.mock('@/shared/lib/firebase', () => ({ db: {} }));
vi.mock('@/shared/lib/devMetrics', () => ({ trackFirestoreRead: vi.fn() }));

import { getRecentUsers, searchUsersByDisplayName } from '@/shared/lib/firestore/userSearch';

describe('people search honours "Aparecer en Buscar y en sugerencias"', () => {
  beforeEach(() => {
    limitMock.mockClear();
    rows = [
      { id: 'ana', data: { displayName: 'Ana' } },
      { id: 'andres', data: { displayName: 'Andrés', showInSearch: false } },
      {
        id: 'anita',
        data: { displayName: 'Anita', showInSearch: true, accountVisibility: 'private' },
      },
      { id: 'me', data: { displayName: 'Yo' } },
    ];
  });

  it('leaves out people who turned it off from search results', async () => {
    const results = await searchUsersByDisplayName('an', 10);
    expect(results.map((person) => person.uid)).toEqual(['ana', 'anita', 'me']);
    expect(results[1].accountVisibility).toBe('private');
    expect(limitMock).toHaveBeenCalledWith(20);
  });

  it('leaves them out of suggestions too, and still fills up to the limit', async () => {
    const suggested = await getRecentUsers(2, 'me');
    expect(suggested.map((person) => person.uid)).toEqual(['ana', 'anita']);
  });
});
