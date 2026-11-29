import type { Firestore } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { mentionNotificationId, mentionTargets, notifyMentions } from './mentions';

type Stored = Record<string, unknown>;

/** Just `doc(path).get()` and `doc(path).create()`, like the code under test uses. */
function fakeDb(seed: Record<string, Stored>) {
  const docs = new Map(Object.entries(seed));
  const db = {
    doc: (path: string) => ({
      get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
      create: async (data: Stored) => {
        if (docs.has(path)) throw Object.assign(new Error('exists'), { code: 6 });
        docs.set(path, data);
      },
    }),
  };
  return { db: db as unknown as Firestore, docs };
}

const people = {
  'users_public/ana': { displayName: 'Ana', photoURL: null },
  'users_public/beto': { displayName: 'Beto' },
  'users_public/caro': { displayName: 'Caro' },
  'users_public/dani': { displayName: 'Dani' },
};

const post = { authorId: 'ana', status: 'ready', groupId: null };

describe('mentionTargets', () => {
  it('keeps valid ids once each, without the author, up to ten', () => {
    expect(mentionTargets(['beto', 'beto', 'ana', '', 'a/b', 3, 'caro'], 'ana')).toEqual([
      'beto',
      'caro',
    ]);
    expect(mentionTargets('beto', 'ana')).toEqual([]);
    expect(
      mentionTargets(
        Array.from({ length: 15 }, (_, i) => `u${i}`),
        'ana',
      ),
    ).toHaveLength(10);
  });
});

describe('notifyMentions', () => {
  it('notifies the people mentioned in a published post, once', async () => {
    const { db, docs } = fakeDb(people);
    const input = { postId: 'p1', commentId: null, fromUid: 'ana', mentions: ['beto'], post };

    expect(await notifyMentions(db, input)).toEqual(['beto']);
    const notification = docs.get(`notifications/${mentionNotificationId('p1', null, 'beto')}`);
    expect(notification).toMatchObject({
      type: 'mention',
      toUid: 'beto',
      fromUid: 'ana',
      fromUserName: 'Ana',
      postId: 'p1',
      commentId: null,
      read: false,
    });

    // A retry or the upload finishing again doesn't notify twice.
    expect(await notifyMentions(db, input)).toEqual([]);
  });

  it('skips unfinished posts, missing people and blocks either way', async () => {
    const { db } = fakeDb({
      ...people,
      'users/caro/blockedUsers/ana': {},
      'users/ana/blockedUsers/dani': {},
    });
    const base = { postId: 'p1', commentId: null, fromUid: 'ana' };

    expect(
      await notifyMentions(db, {
        ...base,
        mentions: ['beto'],
        post: { ...post, status: 'uploading' },
      }),
    ).toEqual([]);
    expect(
      await notifyMentions(db, { ...base, mentions: ['ghost', 'caro', 'dani', 'beto'], post }),
    ).toEqual(['beto']);
  });

  it('respects a private account: only its followers hear about it', async () => {
    const { db } = fakeDb({
      ...people,
      'users_public/ana': { displayName: 'Ana', accountVisibility: 'private' },
      'users/ana/followers/beto': {},
    });

    expect(
      await notifyMentions(db, {
        postId: 'p1',
        commentId: null,
        fromUid: 'ana',
        mentions: ['beto', 'caro'],
        post,
      }),
    ).toEqual(['beto']);
  });

  it('for a comment, also skips a block between the commenter and the person mentioned', async () => {
    const { db, docs } = fakeDb({ ...people, 'users/dani/blockedUsers/beto': {} });

    expect(
      await notifyMentions(db, {
        postId: 'p1',
        commentId: 'c1',
        fromUid: 'beto',
        mentions: ['caro', 'dani'],
        post,
      }),
    ).toEqual(['caro']);
    expect(docs.get('notifications/mention_p1_c1_caro')).toMatchObject({
      fromUid: 'beto',
      fromUserName: 'Beto',
      commentId: 'c1',
    });
  });
});
