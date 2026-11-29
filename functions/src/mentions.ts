import { FieldValue, type DocumentData, type Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS } from './firestoreContract';
import { isPostReadId, isPublishedPost, PostReadAccess } from './postReadAccess';

/** At most this many people per post or comment (firestore.rules checks the same). */
export const MAX_MENTIONS = 10;

/** The people a post or comment mentions: valid ids, once each, never the author. */
export function mentionTargets(raw: unknown, authorId: string): string[] {
  if (!Array.isArray(raw)) return [];
  const targets = new Set<string>();
  for (const value of raw) {
    if (isPostReadId(value) && value !== authorId) targets.add(value);
    if (targets.size >= MAX_MENTIONS) break;
  }
  return [...targets];
}

export const mentionNotificationId = (postId: string, commentId: string | null, toUid: string) =>
  `mention_${postId}_${commentId ?? 'post'}_${toUid}`;

const ALREADY_EXISTS = 6;

const isAlreadyExists = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  ((error as { code?: unknown }).code === ALREADY_EXISTS ||
    (error as { code?: unknown }).code === 'already-exists');

/**
 * "Ana te mencionó…": one activity notification per person mentioned in a published post or in a
 * comment, only for people who can see that post and with no block either way. Running twice
 * (retries, an upload finishing) never notifies twice. Returns who was notified.
 */
export async function notifyMentions(
  db: Firestore,
  input: {
    postId: string;
    /** Null for the post itself. */
    commentId: string | null;
    /** Who wrote the post or the comment. */
    fromUid: string;
    mentions: unknown;
    post: DocumentData;
  },
): Promise<string[]> {
  const { postId, commentId, fromUid, post } = input;
  if (!isPostReadId(postId) || !isPostReadId(fromUid) || !isPublishedPost(post)) return [];
  const targets = mentionTargets(input.mentions, fromUid);
  if (targets.length === 0) return [];

  const author = await db.doc(`${COLLECTIONS.usersPublic}/${fromUid}`).get();
  if (!author.exists) return [];
  const authorData = author.data() ?? {};
  const fromUserName =
    typeof authorData.displayName === 'string' ? authorData.displayName.slice(0, 120) : null;
  const fromUserPhoto =
    typeof authorData.photoURL === 'string' && authorData.photoURL.length <= 600
      ? authorData.photoURL
      : null;

  const notified: string[] = [];
  for (const toUid of targets) {
    const access = new PostReadAccess(db, toUid);
    if (!(await access.get(`${COLLECTIONS.usersPublic}/${toUid}`)).exists) continue;
    // The post's own audience (group, private account, blocks with its author) and, for a
    // comment, no block between the commenter and the person mentioned.
    if (!(await access.post(post))) continue;
    if (commentId && (await access.blocked(fromUid))) continue;

    try {
      await db
        .doc(`${COLLECTIONS.notifications}/${mentionNotificationId(postId, commentId, toUid)}`)
        .create({
          type: 'mention',
          toUid,
          fromUid,
          fromUserName,
          fromUserPhoto,
          postId,
          commentId,
          postSnippet: null,
          commentText: null,
          createdAt: FieldValue.serverTimestamp(),
          read: false,
        });
      notified.push(toUid);
    } catch (error) {
      if (!isAlreadyExists(error)) throw error;
    }
  }
  return notified;
}
