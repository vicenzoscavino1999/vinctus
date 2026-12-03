import type { DocumentData, Firestore } from 'firebase-admin/firestore';
import type { BatchResponse, MulticastMessage } from 'firebase-admin/messaging';
import { COLLECTIONS, SUBCOLLECTIONS } from './firestoreContract';

/**
 * Push alerts: the bell's activity and chat messages, sent to the devices saved in
 * push_tokens/{token} (the web saves them from Ajustes > Notificaciones). They follow the
 * person's settings ("Solo menciones", push off), muted chats and blocks.
 */

/** Alerts go to at most this many devices per person, the most recently seen first. */
export const MAX_DEVICES = 10;
/** A group message alerts at most this many members. */
export const MAX_GROUP_RECIPIENTS = 200;
/** `where('uid', 'in', …)` takes at most this many values. */
const IN_QUERY_LIMIT = 30;
const BODY_MAX = 140;

export type PushPlatform = 'web' | 'ios';

export interface PushDevice {
  token: string;
  platform: PushPlatform;
}

export interface PushAlert {
  title: string;
  body: string;
  /** A path inside the app, e.g. /post/abc. */
  link: string;
  /** Alerts with the same tag replace each other (one post, one chat). */
  tag: string;
}

/** Only what is used from `admin.messaging()`, so tests can stand in for it. */
export interface PushSender {
  sendEachForMulticast(message: MulticastMessage): Promise<BatchResponse>;
}

/** Errors that mean the device no longer takes alerts: its token is deleted. */
const STALE_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

const shorten = (text: string) =>
  text.length > BODY_MAX ? `${text.slice(0, BODY_MAX - 1).trimEnd()}…` : text;

/** The bell's sentence for one notification, as an alert; null for anything else. */
export function activityAlert(data: DocumentData): PushAlert | null {
  const name = nonEmpty(data.fromUserName) ?? 'Alguien';
  const fromUid = nonEmpty(data.fromUid);
  const postId = nonEmpty(data.postId);
  const alert = (body: string, link: string, tag: string): PushAlert => ({
    title: 'Vinctus',
    body: `${name} ${body}`,
    link,
    tag,
  });
  switch (data.type) {
    case 'post_like':
      return postId
        ? alert('le dio “Me gusta” a tu publicación', `/post/${postId}`, `post:${postId}`)
        : null;
    case 'post_comment':
      return postId
        ? alert('comentó en tu publicación', `/post/${postId}`, `post:${postId}`)
        : null;
    case 'mention':
      return postId
        ? alert(
            nonEmpty(data.commentId)
              ? 'te mencionó en un comentario'
              : 'te mencionó en una publicación',
            `/post/${postId}${nonEmpty(data.commentId) ? `?comment=${encodeURIComponent(data.commentId)}` : ''}`,
            `post:${postId}`,
          )
        : null;
    case 'follow':
      return fromUid ? alert('empezó a seguirte', `/user/${fromUid}`, `follow:${fromUid}`) : null;
    default:
      return null;
  }
}

/** A chat message as an alert: the sender (and the group) and what they wrote. */
export function messageAlert(input: {
  conversationId: string;
  senderName: string | null;
  text: string | null;
  attachmentCount: number;
  groupName: string | null;
}): PushAlert {
  const sender = nonEmpty(input.senderName) ?? 'Alguien';
  const text =
    nonEmpty(input.text) ??
    (input.attachmentCount > 1
      ? `Envió ${input.attachmentCount} archivos`
      : input.attachmentCount === 1
        ? 'Envió un archivo'
        : 'Nuevo mensaje');
  const groupName = nonEmpty(input.groupName);
  return {
    title: groupName ?? sender,
    body: shorten(groupName ? `${sender}: ${text}` : text),
    link: `/messages?conversation=${encodeURIComponent(input.conversationId)}`,
    tag: `chat:${input.conversationId}`,
  };
}

export type AlertKind = 'activity' | 'mention' | 'message';

/** Push off stops everything; "Solo menciones" keeps mentions and messages. */
export function wantsAlert(userData: DocumentData | undefined, kind: AlertKind): boolean {
  const settings = userData?.settings?.notifications ?? {};
  if (settings.pushEnabled === false) return false;
  if (kind === 'activity' && settings.mentionsOnly === true) return false;
  return true;
}

/** A chat member who muted it, for good or until a time still ahead. */
export function isMuted(member: DocumentData | undefined, now: Date): boolean {
  if (member?.muted !== true) return false;
  const until = member.mutedUntil;
  const untilDate =
    until && typeof until.toDate === 'function'
      ? (until.toDate() as Date)
      : until instanceof Date
        ? until
        : null;
  return !untilDate || untilDate.getTime() > now.getTime();
}

const millis = (value: unknown): number =>
  value && typeof (value as { toMillis?: unknown }).toMillis === 'function'
    ? (value as { toMillis: () => number }).toMillis()
    : 0;

/** Each person's devices, newest first, at most MAX_DEVICES each. */
export async function devicesOf(db: Firestore, uids: string[]): Promise<Map<string, PushDevice[]>> {
  const found = new Map<string, { device: PushDevice; seen: number }[]>();
  const unique = [...new Set(uids)];
  for (let start = 0; start < unique.length; start += IN_QUERY_LIMIT) {
    const chunk = unique.slice(start, start + IN_QUERY_LIMIT);
    const snapshot = await db
      .collection(COLLECTIONS.pushTokens)
      .where('uid', 'in', chunk)
      .limit(chunk.length * MAX_DEVICES * 2)
      .get();
    for (const doc of snapshot.docs) {
      const data = doc.data();
      if (typeof data.uid !== 'string') continue;
      const list = found.get(data.uid) ?? [];
      list.push({
        device: { token: doc.id, platform: data.platform === 'ios' ? 'ios' : 'web' },
        seen: millis(data.updatedAt),
      });
      found.set(data.uid, list);
    }
  }
  const devices = new Map<string, PushDevice[]>();
  for (const [uid, list] of found) {
    list.sort((a, b) => b.seen - a.seen);
    devices.set(
      uid,
      list.slice(0, MAX_DEVICES).map((entry) => entry.device),
    );
  }
  return devices;
}

/**
 * The messages for one alert. The web gets only data, and its service worker
 * (public/push-sw.js) shows it; the iPhone gets a regular alert.
 */
export function buildMessages(devices: PushDevice[], alert: PushAlert): MulticastMessage[] {
  const messages: MulticastMessage[] = [];
  const web = devices.filter((device) => device.platform === 'web').map((device) => device.token);
  const ios = devices.filter((device) => device.platform === 'ios').map((device) => device.token);
  if (web.length > 0) {
    messages.push({
      tokens: web,
      data: { title: alert.title, body: alert.body, link: alert.link, tag: alert.tag },
      webpush: { headers: { Urgency: 'high', TTL: '86400' } },
    });
  }
  if (ios.length > 0) {
    messages.push({
      tokens: ios,
      notification: { title: alert.title, body: alert.body },
      data: { link: alert.link, tag: alert.tag },
      apns: { payload: { aps: { sound: 'default', threadId: alert.tag } } },
    });
  }
  return messages;
}

/** Sends one alert to the devices and forgets the ones that no longer exist. */
export async function sendAlert(
  db: Firestore,
  sender: PushSender,
  devices: PushDevice[],
  alert: PushAlert,
): Promise<number> {
  let sent = 0;
  const stale: string[] = [];
  for (const message of buildMessages(devices, alert)) {
    const result = await sender.sendEachForMulticast(message);
    sent += result.successCount;
    result.responses.forEach((response, index) => {
      if (!response.success && STALE_TOKEN_CODES.has(response.error?.code ?? '')) {
        stale.push(message.tokens[index]);
      }
    });
  }
  await Promise.all(stale.map((token) => db.doc(`${COLLECTIONS.pushTokens}/${token}`).delete()));
  return sent;
}

const blockedEitherWay = async (db: Firestore, a: string, b: string) => {
  const [ab, ba] = await Promise.all([
    db.doc(`${COLLECTIONS.users}/${a}/${SUBCOLLECTIONS.blockedUsers}/${b}`).get(),
    db.doc(`${COLLECTIONS.users}/${b}/${SUBCOLLECTIONS.blockedUsers}/${a}`).get(),
  ]);
  return ab.exists || ba.exists;
};

/** notifications/{id} was created: alert its recipient. Returns how many devices got it. */
export async function pushActivity(
  db: Firestore,
  sender: () => PushSender,
  data: DocumentData,
): Promise<number> {
  const alert = activityAlert(data);
  const toUid = nonEmpty(data.toUid);
  const fromUid = nonEmpty(data.fromUid);
  if (!alert || !toUid || !fromUid || toUid === fromUid) return 0;
  // Most people have no device saved: that costs one query and nothing else.
  const devices = (await devicesOf(db, [toUid])).get(toUid) ?? [];
  if (devices.length === 0) return 0;
  const [user, blocked] = await Promise.all([
    db.doc(`${COLLECTIONS.users}/${toUid}`).get(),
    blockedEitherWay(db, toUid, fromUid),
  ]);
  if (blocked || !wantsAlert(user.data(), data.type === 'mention' ? 'mention' : 'activity')) {
    return 0;
  }
  return sendAlert(db, sender(), devices, alert);
}

/**
 * conversations/{id}/messages/{id} was created (and kept by moderation): alert the other
 * members who have a device, didn't mute the chat, want alerts and have no block with the
 * sender. Returns how many devices got it.
 */
export async function pushMessage(
  db: Firestore,
  sender: () => PushSender,
  input: { conversationId: string; message: DocumentData; now?: Date },
): Promise<number> {
  const { conversationId, message } = input;
  const senderId = nonEmpty(message.senderId);
  if (!senderId || message.messageType === 'system') return 0;
  const conversation = await db.doc(`${COLLECTIONS.conversations}/${conversationId}`).get();
  const data = conversation.data();
  if (!conversation.exists || !data) return 0;

  const membersPath = `${COLLECTIONS.conversations}/${conversationId}/${SUBCOLLECTIONS.members}`;
  let recipients: string[] = [];
  let groupName: string | null = null;
  const knownMembers = new Map<string, DocumentData>();
  if (data.type === 'direct' && Array.isArray(data.memberIds)) {
    recipients = data.memberIds.filter(
      (uid: unknown): uid is string => typeof uid === 'string' && uid !== senderId,
    );
  } else if (data.type === 'group') {
    const members = await db
      .collection(membersPath)
      .limit(MAX_GROUP_RECIPIENTS + 1)
      .get();
    for (const member of members.docs) {
      if (member.id === senderId) continue;
      knownMembers.set(member.id, member.data());
      recipients.push(member.id);
    }
    recipients = recipients.slice(0, MAX_GROUP_RECIPIENTS);
  }
  if (recipients.length === 0) return 0;

  const devices = await devicesOf(db, recipients);
  const reachable = recipients.filter((uid) => (devices.get(uid)?.length ?? 0) > 0);
  if (reachable.length === 0) return 0;

  if (data.type === 'group' && typeof data.groupId === 'string' && data.groupId) {
    const group = await db.doc(`${COLLECTIONS.groups}/${data.groupId}`).get();
    groupName = nonEmpty(group.data()?.name) ?? 'Grupo';
  }
  const attachments = Array.isArray(message.attachments) ? message.attachments.length : 0;
  const alert = messageAlert({
    conversationId,
    senderName: nonEmpty(message.senderName),
    text: nonEmpty(message.text),
    attachmentCount: attachments,
    groupName,
  });
  const now = input.now ?? new Date();

  let sent = 0;
  for (const uid of reachable) {
    const [member, user, blocked] = await Promise.all([
      knownMembers.has(uid)
        ? Promise.resolve(knownMembers.get(uid))
        : db
            .doc(`${membersPath}/${uid}`)
            .get()
            .then((doc) => doc.data()),
      db.doc(`${COLLECTIONS.users}/${uid}`).get(),
      blockedEitherWay(db, uid, senderId),
    ]);
    if (blocked || isMuted(member, now) || !wantsAlert(user.data(), 'message')) continue;
    sent += await sendAlert(db, sender(), devices.get(uid) ?? [], alert);
  }
  return sent;
}
