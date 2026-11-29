import { beforeEach, describe, expect, it, vi } from 'vitest';

const docs = new Map<string, Record<string, unknown>>();
const unreadable = new Set<string>();
const deniedWrites = new Set<string>();
const writes: string[] = [];

const docRef = (path: string) => ({ id: path.split('/').pop() ?? '', path });
const permissionDenied = () => Object.assign(new Error('denied'), { code: 'permission-denied' });

vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  doc: vi.fn((_db, ...segments: string[]) => docRef(segments.join('/'))),
  getDoc: vi.fn(async (ref: { id: string; path: string }) => {
    if (unreadable.has(ref.path)) throw permissionDenied();
    const data = docs.get(ref.path);
    return {
      id: ref.id,
      exists: () => data !== undefined,
      data: () => (data ? { ...data } : undefined),
    };
  }),
  setDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
    if (deniedWrites.has(ref.path)) throw permissionDenied();
    writes.push(ref.path);
    docs.set(ref.path, data);
  }),
  updateDoc: vi.fn(async () => undefined),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
}));

vi.mock('@/shared/lib/firebase', () => ({ db: {} }));

vi.mock('@/shared/lib/devMetrics', () => ({
  trackFirestoreListener: vi.fn(),
  trackFirestoreRead: vi.fn(),
  trackFirestoreWrite: vi.fn(),
}));

import {
  canOpenDirectConversation,
  DirectMessagesClosedError,
  getOrCreateDirectConversation,
  isDirectMessagesClosedError,
} from '@/shared/lib/firestore/messaging';
import { AppError, toAppError } from '@/shared/lib/errors';

describe('direct messages turned off', () => {
  beforeEach(() => {
    docs.clear();
    unreadable.clear();
    deniedWrites.clear();
    writes.length = 0;
    // A conversation nobody created yet can't be read (the rule needs its members).
    unreadable.add('conversations/dm_user_a_user_b');
  });

  it('opens a chat when the other person accepts new messages', async () => {
    docs.set('users_public/user_b', { allowDirectMessages: true });
    await expect(canOpenDirectConversation('user_a', 'user_b')).resolves.toBe(true);

    docs.set('users_public/user_b', {});
    await expect(canOpenDirectConversation('user_a', 'user_b')).resolves.toBe(true);
  });

  it('only lets people they follow, or an existing chat, through when turned off', async () => {
    docs.set('users_public/user_b', { allowDirectMessages: false });
    await expect(canOpenDirectConversation('user_a', 'user_b')).resolves.toBe(false);

    docs.set('users/user_a/followers/user_b', { uid: 'user_b' });
    await expect(canOpenDirectConversation('user_a', 'user_b')).resolves.toBe(true);

    docs.delete('users/user_a/followers/user_b');
    unreadable.delete('conversations/dm_user_a_user_b');
    docs.set('conversations/dm_user_a_user_b', { type: 'direct' });
    await expect(canOpenDirectConversation('user_a', 'user_b', false)).resolves.toBe(true);
  });

  it('throws DirectMessagesClosedError when the rule refuses a new chat', async () => {
    docs.set('users_public/user_b', { allowDirectMessages: false });
    deniedWrites.add('conversations/dm_user_a_user_b');

    const error = await getOrCreateDirectConversation('user_a', 'user_b').catch((e) => e);
    expect(error).toBeInstanceOf(DirectMessagesClosedError);
    expect(writes).toEqual([]);
    // Still recognised once the feature layer wraps it in an AppError.
    const wrapped = toAppError(error, { operation: 'profile.getOrCreateDirectConversation' });
    expect(wrapped).toBeInstanceOf(AppError);
    expect(isDirectMessagesClosedError(wrapped)).toBe(true);
    expect(isDirectMessagesClosedError(new Error('other'))).toBe(false);
  });
});
