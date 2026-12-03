import type { Firestore } from 'firebase-admin/firestore';
import type { BatchResponse, MulticastMessage } from 'firebase-admin/messaging';
import { describe, expect, it } from 'vitest';
import {
  activityAlert,
  buildMessages,
  isMuted,
  messageAlert,
  pushActivity,
  pushMessage,
  wantsAlert,
  type PushSender,
} from './push';

type Stored = Record<string, unknown>;

const at = (ms: number) => ({ toMillis: () => ms });

/** Just the reads and deletes push.ts uses, over a flat map of document paths. */
function fakeDb(seed: Record<string, Stored>) {
  const docs = new Map(Object.entries(seed));
  const snapshotOf = (path: string) => ({
    id: path.split('/').pop() ?? '',
    exists: docs.has(path),
    data: () => docs.get(path),
  });
  const childrenOf = (collection: string) =>
    [...docs.keys()].filter(
      (path) =>
        path.startsWith(`${collection}/`) && !path.slice(collection.length + 1).includes('/'),
    );
  const query = (collection: string, filter?: (data: Stored) => boolean, max = Infinity) => ({
    where: (field: string, _op: 'in', values: unknown[]) =>
      query(collection, (data) => values.includes(data[field]), max),
    limit: (n: number) => query(collection, filter, n),
    get: async () => ({
      docs: childrenOf(collection)
        .filter((path) => !filter || filter(docs.get(path) ?? {}))
        .slice(0, max)
        .map(snapshotOf),
    }),
  });
  const db = {
    doc: (path: string) => ({
      get: async () => snapshotOf(path),
      delete: async () => void docs.delete(path),
    }),
    collection: (path: string) => query(path),
  };
  return { db: db as unknown as Firestore, docs };
}

/** Records every send; tokens listed in `gone` answer as no longer registered. */
function fakeSender(gone: string[] = []) {
  const sent: MulticastMessage[] = [];
  const sender: PushSender = {
    sendEachForMulticast: async (message) => {
      sent.push(message);
      const responses = message.tokens.map((token) =>
        gone.includes(token)
          ? {
              success: false,
              error: { code: 'messaging/registration-token-not-registered' },
            }
          : { success: true, messageId: `m-${token}` },
      );
      return {
        responses,
        successCount: responses.filter((r) => r.success).length,
        failureCount: responses.filter((r) => !r.success).length,
      } as unknown as BatchResponse;
    },
  };
  return { sender: () => sender, sent };
}

const like = {
  type: 'post_like',
  toUid: 'ana',
  fromUid: 'beto',
  fromUserName: 'Beto',
  postId: 'p1',
};

describe('push alerts', () => {
  it('words the alerts like the bell', () => {
    expect(activityAlert(like)).toEqual({
      title: 'Vinctus',
      body: 'Beto le dio “Me gusta” a tu publicación',
      link: '/post/p1',
      tag: 'post:p1',
    });
    expect(activityAlert({ ...like, type: 'mention', commentId: 'c1' })?.link).toBe(
      '/post/p1?comment=c1',
    );
    expect(activityAlert({ ...like, type: 'mention', commentId: 'c1' })?.body).toBe(
      'Beto te mencionó en un comentario',
    );
    expect(activityAlert({ ...like, type: 'follow', postId: null })).toMatchObject({
      body: 'Beto empezó a seguirte',
      link: '/user/beto',
    });
    expect(activityAlert({ ...like, type: 'other' })).toBeNull();

    expect(
      messageAlert({
        conversationId: 'grp_g1',
        senderName: 'Beto',
        text: 'x'.repeat(200),
        attachmentCount: 0,
        groupName: 'Club',
      }),
    ).toMatchObject({ title: 'Club', link: '/messages?conversation=grp_g1', tag: 'chat:grp_g1' });
    expect(
      messageAlert({
        conversationId: 'dm_a_b',
        senderName: 'Beto',
        text: null,
        attachmentCount: 1,
        groupName: null,
      }),
    ).toMatchObject({ title: 'Beto', body: 'Envió un archivo' });
  });

  it('follows push off, Solo menciones and muted chats', () => {
    expect(wantsAlert(undefined, 'activity')).toBe(true);
    expect(wantsAlert({ settings: { notifications: { pushEnabled: false } } }, 'message')).toBe(
      false,
    );
    const mentionsOnly = { settings: { notifications: { mentionsOnly: true } } };
    expect(wantsAlert(mentionsOnly, 'activity')).toBe(false);
    expect(wantsAlert(mentionsOnly, 'mention')).toBe(true);
    expect(wantsAlert(mentionsOnly, 'message')).toBe(true);

    const now = new Date('2026-11-29T12:00:00Z');
    expect(isMuted({ muted: true, mutedUntil: null }, now)).toBe(true);
    expect(isMuted({ muted: true, mutedUntil: new Date('2026-11-29T13:00:00Z') }, now)).toBe(true);
    expect(isMuted({ muted: true, mutedUntil: new Date('2026-11-29T11:00:00Z') }, now)).toBe(false);
    expect(isMuted({ muted: false }, now)).toBe(false);
  });

  it('sends data to the web and a regular alert to the iPhone', () => {
    const alert = activityAlert(like)!;
    const [web, ios] = buildMessages(
      [
        { token: 'w1', platform: 'web' },
        { token: 'i1', platform: 'ios' },
      ],
      alert,
    );
    expect(web).toMatchObject({ tokens: ['w1'], data: { link: '/post/p1', tag: 'post:p1' } });
    expect(web.notification).toBeUndefined();
    expect(ios).toMatchObject({ tokens: ['i1'], notification: { title: 'Vinctus' } });
  });

  it('alerts the recipient of an activity and forgets devices that are gone', async () => {
    const { db, docs } = fakeDb({
      'users/ana': { settings: { notifications: { pushEnabled: true } } },
      'push_tokens/new': { uid: 'ana', platform: 'web', updatedAt: at(2) },
      'push_tokens/old': { uid: 'ana', platform: 'web', updatedAt: at(1) },
      'push_tokens/other': { uid: 'caro', platform: 'web', updatedAt: at(3) },
    });
    const { sender, sent } = fakeSender(['old']);

    expect(await pushActivity(db, sender, like)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].tokens).toEqual(['new', 'old']);
    expect(docs.has('push_tokens/old')).toBe(false);
    expect(docs.has('push_tokens/new')).toBe(true);
  });

  it('sends nothing with no device, push off, Solo menciones or a block', async () => {
    const device = { 'push_tokens/t1': { uid: 'ana', platform: 'web', updatedAt: at(1) } };
    const cases: Record<string, Stored>[] = [
      {},
      { ...device, 'users/ana': { settings: { notifications: { pushEnabled: false } } } },
      { ...device, 'users/ana': { settings: { notifications: { mentionsOnly: true } } } },
      { ...device, 'users/ana/blockedUsers/beto': { uid: 'beto' } },
      { ...device, 'users/beto/blockedUsers/ana': { uid: 'ana' } },
    ];
    for (const seed of cases) {
      const { db } = fakeDb(seed);
      const { sender, sent } = fakeSender();
      expect(await pushActivity(db, sender, like)).toBe(0);
      expect(sent).toHaveLength(0);
    }
    // With Solo menciones, a mention still arrives.
    const { db } = fakeDb(cases[2]);
    const { sender } = fakeSender();
    expect(await pushActivity(db, sender, { ...like, type: 'mention' })).toBe(1);
  });

  it('alerts the other chat members, except who muted it or blocked the sender', async () => {
    const { db } = fakeDb({
      'conversations/grp_g1': { type: 'group', groupId: 'g1' },
      'groups/g1': { name: 'Club de Jazz' },
      'conversations/grp_g1/members/beto': { uid: 'beto', muted: false },
      'conversations/grp_g1/members/ana': { uid: 'ana', muted: false },
      'conversations/grp_g1/members/caro': { uid: 'caro', muted: true, mutedUntil: null },
      'conversations/grp_g1/members/dani': { uid: 'dani', muted: false },
      'users/dani/blockedUsers/beto': { uid: 'beto' },
      'push_tokens/beto-phone': { uid: 'beto', platform: 'web', updatedAt: at(1) },
      'push_tokens/ana-web': { uid: 'ana', platform: 'web', updatedAt: at(1) },
      'push_tokens/caro-web': { uid: 'caro', platform: 'web', updatedAt: at(1) },
      'push_tokens/dani-web': { uid: 'dani', platform: 'web', updatedAt: at(1) },
    });
    const { sender, sent } = fakeSender();
    const message = { senderId: 'beto', senderName: 'Beto', text: 'Hola', messageType: 'text' };

    expect(await pushMessage(db, sender, { conversationId: 'grp_g1', message })).toBe(1);
    expect(sent.map((m) => m.tokens)).toEqual([['ana-web']]);
    expect(sent[0].data).toMatchObject({ title: 'Club de Jazz', body: 'Beto: Hola' });

    const system = await pushMessage(db, sender, {
      conversationId: 'grp_g1',
      message: { ...message, messageType: 'system' },
    });
    expect(system).toBe(0);
  });

  it('alerts the other person of a direct chat', async () => {
    const { db } = fakeDb({
      'conversations/dm_ana_beto': { type: 'direct', memberIds: ['ana', 'beto'] },
      'conversations/dm_ana_beto/members/ana': { uid: 'ana', muted: false },
      'push_tokens/ana-web': { uid: 'ana', platform: 'web', updatedAt: at(1) },
    });
    const { sender, sent } = fakeSender();
    const message = { senderId: 'beto', senderName: 'Beto', text: '¿Vienes?' };

    expect(await pushMessage(db, sender, { conversationId: 'dm_ana_beto', message })).toBe(1);
    expect(sent[0].data).toMatchObject({ title: 'Beto', body: '¿Vienes?' });
  });
});
