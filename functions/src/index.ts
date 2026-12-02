/**
 * Vinctus Cloud Functions
 * Production-ready atomic counters and triggers with deduplication
 *
 * Features:
 * - Atomic memberCount for groups
 * - Atomic likesCount for posts
 * - Cascade cleanup on delete
 * - Event deduplication (at-least-once safety)
 * - Atomic decrement with negative prevention
 * - Parent existence checks
 */

import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import { FieldValue, type DocumentData } from 'firebase-admin/firestore';
import {
  inferQueuePriority,
  inferQueueSource,
  inferReportTargetType,
  messageReportKey,
  moderateUserText,
  newlyMatchedTerms,
} from './moderation';
import { clearLastMessagePreview, deleteMessageMedia } from './moderationActions';
import { reconcileUserPostCount } from './postCounts';
import {
  acceptFollowRequestInTransaction,
  cleanupFollowStateOnBlock,
  reconcileUserFollowersCount,
  reconcileUserFollowingCount,
} from './followCounts';
import { reconcilePostLikes, reconcilePostComments } from './postEngagementCounts';
import {
  ABANDONED_POST_STATUS,
  cleanupAbandonedPostUploads,
  isUnfinishedPostStatus,
  reserveDeletedUnfinishedPost,
} from './postUploadCleanup';
import {
  cleanupDeletedGroupJoinRequests,
  cleanupDeletedGroupMembersAndMemberships,
  reconcileGroupMemberCount,
} from './groupCounts';
import { cleanupDeletedStoryMedia } from './storyCleanup';
import {
  cleanupDeletedCollection,
  cleanupDeletedCollectionItemMedia,
  reconcileCollectionItemCount,
} from './collectionCleanup';
import { reconcileArenaDebateLikeCount } from './arenaCounts';
import { notifyMentions } from './mentions';
import { pushActivity, pushMessage } from './push';
import { isPublishedPost } from './postReadAccess';
export {
  readPosts,
  readPostMedia,
  onPostMediaFinalized,
  onPostMediaMetadataUpdated,
} from './postReadEndpoints';
import {
  COLLECTIONS,
  SERVER_COLLECTIONS,
  SUBCOLLECTIONS,
  storagePrefix,
} from './firestoreContract';

// Initialize Firebase Admin
admin.initializeApp();
const db = admin.firestore();

export const reserveEventSeat = functions.https.onCall(async (data, context) => {
  const uid = context.auth?.uid;
  if (!uid) throw new functions.https.HttpsError('unauthenticated', 'Inicia sesión para unirte.');
  const id = data?.eventId;
  if (typeof id !== 'string' || !id || id.includes('/') || id.length > 1500) {
    throw new functions.https.HttpsError('invalid-argument', 'Encuentro no válido.');
  }
  const event = db.collection(COLLECTIONS.events).doc(id);
  const attendees = event.collection(SUBCOLLECTIONS.attendees);
  const member = attendees.doc(uid);
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(event);
    const info = snapshot.data();
    if (!info || (info.visibility !== 'public' && info.createdBy !== uid)) {
      throw new functions.https.HttpsError('permission-denied', 'Encuentro no disponible.');
    }
    if ((await tx.get(member)).exists) return;
    if ((info.endAt ?? info.startAt).toMillis() <= Date.now()) {
      throw new functions.https.HttpsError('failed-precondition', 'El encuentro ya terminó.');
    }
    if (info.capacity > 0 && (await tx.get(attendees.count())).data().count >= info.capacity) {
      throw new functions.https.HttpsError('failed-precondition', 'Aforo completo.');
    }
    // Serialize reservations on the parent, including events created before this workflow.
    tx.update(event, { lastReservationAt: FieldValue.serverTimestamp() });
    tx.create(member, { uid, joinedAt: FieldValue.serverTimestamp() });
  });
  return { joined: true };
});

// Capacity edits and reservations lock the same event. Counting attendee documents also
// covers older reservations whose asynchronous display counter has not caught up yet.
export const editEncounter = functions.https.onCall(async (data, context) => {
  const uid = context.auth?.uid;
  if (!uid) throw new functions.https.HttpsError('unauthenticated', 'Inicia sesión.');
  const nullableText = (value: unknown, max: number) =>
    value === null || (typeof value === 'string' && value.length <= max);
  const validTime = (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= -62135596800000 &&
    value <= 253402300799999;
  if (
    !data ||
    typeof data.eventId !== 'string' ||
    !data.eventId ||
    data.eventId.includes('/') ||
    typeof data.title !== 'string' ||
    !data.title.trim() ||
    data.title.length > 120 ||
    !nullableText(data.description, 2000) ||
    !nullableText(data.city, 80) ||
    !nullableText(data.venue, 120) ||
    !nullableText(data.coverUrl, 600) ||
    !validTime(data.startAt) ||
    (data.endAt !== null && (!validTime(data.endAt) || data.endAt < data.startAt)) ||
    !['public', 'private'].includes(data.visibility) ||
    (data.capacity !== null &&
      !(Number.isInteger(data.capacity) && data.capacity >= 0 && data.capacity <= 100000))
  ) {
    throw new functions.https.HttpsError('invalid-argument', 'Revisa los datos del encuentro.');
  }
  const event = db.collection(COLLECTIONS.events).doc(data.eventId);
  await db.runTransaction(async (tx) => {
    const current = (await tx.get(event)).data();
    if (!current || current.createdBy !== uid) {
      throw new functions.https.HttpsError('permission-denied', 'No puedes editar este encuentro.');
    }
    if (data.capacity > 0 && current.capacity !== data.capacity) {
      const booked = (await tx.get(event.collection(SUBCOLLECTIONS.attendees).count())).data()
        .count;
      if (data.capacity < booked) {
        throw new functions.https.HttpsError(
          'failed-precondition',
          'El aforo mínimo es ' + booked + ' por las reservas confirmadas.',
        );
      }
    }
    tx.update(event, {
      title: data.title.trim(),
      city: data.city,
      venue: data.venue,
      description: data.description,
      capacity: data.capacity,
      visibility: data.visibility,
      coverUrl: data.coverUrl,
      startAt: admin.firestore.Timestamp.fromMillis(data.startAt),
      endAt: data.endAt === null ? null : admin.firestore.Timestamp.fromMillis(data.endAt),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
});

// ==========================================================
// 🏆 REPUTATION / KARMA SETTINGS
// ==========================================================

type ApplyToBatch<T> = (batch: admin.firestore.WriteBatch, item: T) => void;

/**
 * Commit write batches sequentially to avoid high write fan-out spikes.
 */
async function commitInBatches<T>(
  items: readonly T[],
  batchSize: number,
  apply: ApplyToBatch<T>,
): Promise<number> {
  if (items.length === 0) {
    return 0;
  }
  if (batchSize <= 0) {
    throw new Error(`Invalid batch size: ${batchSize}`);
  }

  let batch = db.batch();
  let operationCount = 0;
  let batchCount = 0;

  for (const item of items) {
    apply(batch, item);
    operationCount += 1;

    if (operationCount === batchSize) {
      await batch.commit();
      batchCount += 1;
      batch = db.batch();
      operationCount = 0;
    }
  }

  if (operationCount > 0) {
    await batch.commit();
    batchCount += 1;
  }

  return batchCount;
}

async function claimModerationEvent(eventId: string): Promise<boolean> {
  const dedupRef = db.collection(SERVER_COLLECTIONS.dedupEvents).doc(`moderation_${eventId}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(dedupRef);
    if (snap.exists) {
      return false;
    }
    tx.create(dedupRef, {
      createdAt: FieldValue.serverTimestamp(),
      processedAt: new Date().toISOString(),
      type: 'moderation',
    });
    return true;
  });
}

async function upsertAutoModerationReport(input: {
  source: 'post' | 'comment' | 'profile' | 'group' | 'message';
  sourceId: string;
  postId: string | null;
  authorId: string;
  matchedTerms: string[];
  /** True when the content was removed (severe terms); false when it only awaits review. */
  removed: boolean;
  conversationId?: string | null;
  reportId?: string;
}): Promise<void> {
  const reportId = input.reportId ?? `auto_${input.source}_${input.sourceId}`;
  const details = input.removed
    ? `Auto moderation removed content with blocked terms: ${input.matchedTerms.join(', ')}`
    : `Auto moderation flagged terms for review: ${input.matchedTerms.join(', ')}`;

  await db.doc(`${COLLECTIONS.reports}/${reportId}`).set(
    {
      reporterUid: 'system_moderation',
      reportedUid: input.authorId || 'unknown_user',
      reason: 'other',
      details,
      conversationId: input.conversationId ?? null,
      status: 'open',
      source: input.source,
      sourceId: input.sourceId,
      postId: input.postId,
      matchedTerms: input.matchedTerms,
      autoAction: input.removed ? 'removed' : 'flagged',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

const stringFields = (data: Record<string, unknown>, fields: readonly string[]) =>
  fields.map((field) => (typeof data[field] === 'string' ? (data[field] as string) : null));

const fieldsChanged = (
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
  fields: readonly string[],
) => !before || fields.some((field) => before[field] !== after[field]);

const POST_MODERATED_FIELDS = ['title', 'text', 'content'] as const;
const PROFILE_MODERATED_FIELDS = ['displayName', 'username', 'bio'] as const;
const GROUP_MODERATED_FIELDS = ['name', 'description'] as const;

const postTexts = (data: Record<string, unknown>) => stringFields(data, POST_MODERATED_FIELDS);

/**
 * Severe terms remove the post; profanity only opens a report so a moderator decides. On an
 * edit (`previousData`), profanity is reported only when the edit adds terms the post didn't have.
 */
async function moderatePostContent(
  postId: string,
  postData: Record<string, unknown>,
  eventId: string,
  previousData: Record<string, unknown> | null = null,
): Promise<void> {
  const claimed = await claimModerationEvent(eventId);
  if (!claimed) {
    functions.logger.info('Moderation event already processed, skipping post moderation', {
      postId,
      eventId,
    });
    return;
  }

  const authorId = typeof postData.authorId === 'string' ? postData.authorId : 'unknown_user';
  const moderation = moderateUserText(postTexts(postData));

  if (!moderation.blocked) {
    const previous = previousData ? moderateUserText(postTexts(previousData)) : null;
    if (newlyMatchedTerms(moderation, previous).length === 0) {
      return;
    }
    await upsertAutoModerationReport({
      source: 'post',
      sourceId: postId,
      postId,
      authorId,
      matchedTerms: moderation.matchedTerms,
      removed: false,
      conversationId: `post_${postId}`,
      reportId: `auto_post_${postId}_${eventId}`,
    });
    functions.logger.info('Post flagged for review by auto moderation', {
      postId,
      authorId,
      matchedTerms: moderation.matchedTerms,
    });
    return;
  }

  await upsertAutoModerationReport({
    source: 'post',
    sourceId: postId,
    postId,
    authorId,
    matchedTerms: moderation.matchedTerms,
    removed: true,
    conversationId: `post_${postId}`,
  });

  await db.doc(`${COLLECTIONS.posts}/${postId}`).delete();
  functions.logger.warn('Post removed by auto moderation', {
    postId,
    authorId,
    matchedTerms: moderation.matchedTerms,
  });
}

async function moderateCommentContent(input: {
  postId: string;
  commentId: string;
  eventId: string;
  commentData: Record<string, unknown>;
}): Promise<void> {
  const { postId, commentId, eventId, commentData } = input;
  const claimed = await claimModerationEvent(eventId);
  if (!claimed) {
    functions.logger.info('Moderation event already processed, skipping comment moderation', {
      postId,
      commentId,
      eventId,
    });
    return;
  }

  const authorId = typeof commentData.authorId === 'string' ? commentData.authorId : 'unknown_user';
  const moderation = moderateUserText(stringFields(commentData, ['text']));
  if (!moderation.flagged) {
    return;
  }

  // Severe terms remove the comment; profanity only opens a report for moderators.
  await upsertAutoModerationReport({
    source: 'comment',
    sourceId: `${postId}_${commentId}`,
    postId,
    authorId,
    matchedTerms: moderation.matchedTerms,
    removed: moderation.blocked,
    conversationId: `post_${postId}_comment_${commentId}`,
  });

  if (!moderation.blocked) {
    functions.logger.info('Comment flagged for review by auto moderation', {
      postId,
      commentId,
      authorId,
      matchedTerms: moderation.matchedTerms,
    });
    return;
  }

  const commentRef = db.doc(
    `${COLLECTIONS.posts}/${postId}/${SUBCOLLECTIONS.comments}/${commentId}`,
  );
  await commentRef.delete();

  functions.logger.warn('Comment removed by auto moderation', {
    postId,
    commentId,
    authorId,
    matchedTerms: moderation.matchedTerms,
  });
}

/**
 * Profiles and groups can't be removed automatically like posts, so blocked terms (severe or
 * profanity) in their texts open a report for moderators instead. Only an edit that adds terms
 * the texts didn't have before is reported, so unrelated edits don't repeat a known report; a new
 * term after a moderator closed the previous report reaches the queue again.
 */
async function flagProfileOrGroupText(input: {
  source: 'profile' | 'group';
  sourceId: string;
  ownerId: string;
  texts: Array<string | null>;
  previousTexts: Array<string | null> | null;
  conversationId: string | null;
  eventId: string;
}): Promise<void> {
  const moderation = moderateUserText(input.texts);
  const previous = input.previousTexts ? moderateUserText(input.previousTexts) : null;
  if (newlyMatchedTerms(moderation, previous).length === 0) {
    return;
  }

  const claimed = await claimModerationEvent(input.eventId);
  if (!claimed) {
    return;
  }

  await upsertAutoModerationReport({
    source: input.source,
    sourceId: input.sourceId,
    postId: null,
    authorId: input.ownerId,
    matchedTerms: moderation.matchedTerms,
    removed: false,
    conversationId: input.conversationId,
    reportId: `auto_${input.source}_${input.sourceId}_${input.eventId}`,
  });

  functions.logger.warn('Profile or group text flagged by auto moderation', {
    source: input.source,
    sourceId: input.sourceId,
    matchedTerms: moderation.matchedTerms,
  });
}

// ==========================================================
// EVENT ATTENDEE COUNTERS (With Deduplication)
// ==========================================================

/**
 * Increment attendeesCount when a user joins an event
 * Trigger: onCreate events/{eventId}/attendees/{userId}
 */
export const onEventAttendeeCreated = functions.firestore
  .document(`${COLLECTIONS.events}/{eventId}/${SUBCOLLECTIONS.attendees}/{userId}`)
  .onCreate(async (snap, context) => {
    const { eventId, userId } = context.params;
    const dedupEventId = context.eventId;

    try {
      functions.logger.info('Event attendee joined', { eventId, userId, dedupEventId });

      const eventRef = db.doc(`${COLLECTIONS.events}/${eventId}`);
      await deduplicatedIncrement(dedupEventId, eventRef, 'attendeesCount', 1);

      functions.logger.info('Event attendeesCount incremented', { eventId, dedupEventId });
    } catch (error) {
      functions.logger.error('Failed to increment event attendeesCount', {
        eventId,
        userId,
        dedupEventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Decrement attendeesCount when a user leaves an event
 * Trigger: onDelete events/{eventId}/attendees/{userId}
 */
export const onEventAttendeeDeleted = functions.firestore
  .document(`${COLLECTIONS.events}/{eventId}/${SUBCOLLECTIONS.attendees}/{userId}`)
  .onDelete(async (snap, context) => {
    const { eventId, userId } = context.params;
    const dedupEventId = context.eventId;

    try {
      functions.logger.info('Event attendee left', { eventId, userId, dedupEventId });

      const eventRef = db.doc(`${COLLECTIONS.events}/${eventId}`);
      await deduplicatedDecrement(dedupEventId, eventRef, 'attendeesCount');

      functions.logger.info('Event attendeesCount decremented', { eventId, dedupEventId });
    } catch (error) {
      functions.logger.error('Failed to decrement event attendeesCount', {
        eventId,
        userId,
        dedupEventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

// ==========================================================
// 🛡️ DEDUPLICATION HELPER
// ==========================================================

/**
 * Execute increment with event deduplication
 * Prevents double-counting on retry
 */
async function deduplicatedIncrement(
  eventId: string,
  docRef: admin.firestore.DocumentReference,
  field: string,
  delta: number,
): Promise<void> {
  const dedupRef = db.collection(SERVER_COLLECTIONS.dedupEvents).doc(eventId);

  await db.runTransaction(async (tx) => {
    const dedupDoc = await tx.get(dedupRef);

    // If already processed, skip
    if (dedupDoc.exists) {
      functions.logger.info('Event already processed, skipping', { eventId });
      return;
    }

    // Mark as processed and increment
    tx.create(dedupRef, {
      createdAt: FieldValue.serverTimestamp(),
      processedAt: new Date().toISOString(),
    });
    tx.update(docRef, {
      [field]: FieldValue.increment(delta),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}

/**
 * Execute decrement with deduplication and negative prevention
 * Prevents double-counting and going below zero
 */
async function deduplicatedDecrement(
  eventId: string,
  docRef: admin.firestore.DocumentReference,
  field: string,
): Promise<void> {
  const dedupRef = db.collection(SERVER_COLLECTIONS.dedupEvents).doc(eventId);

  await db.runTransaction(async (tx) => {
    const dedupDoc = await tx.get(dedupRef);

    // If already processed, skip
    if (dedupDoc.exists) {
      functions.logger.info('Event already processed, skipping', { eventId });
      return;
    }

    // Check current value atomically
    const parentDoc = await tx.get(docRef);

    // If parent doesn't exist, skip (already deleted)
    if (!parentDoc.exists) {
      functions.logger.warn("Parent document doesn't exist, skipping decrement", {
        path: docRef.path,
      });
      return;
    }

    const currentValue = (parentDoc.data()?.[field] ?? 0) as number;

    // Only decrement if > 0
    if (currentValue <= 0) {
      functions.logger.warn('Counter already at 0, skipping decrement', {
        path: docRef.path,
        field,
        currentValue,
      });
      return;
    }

    // Mark as processed and decrement
    tx.create(dedupRef, {
      createdAt: FieldValue.serverTimestamp(),
      processedAt: new Date().toISOString(),
    });
    tx.update(docRef, {
      [field]: currentValue - 1,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}

// ==========================================================
// 🧮 KARMA UPDATES (Posts Likes)
// ==========================================================

// ==========================================================
// FOLLOW COUNTERS (Reconciled from subcollection counts)
// ==========================================================

export const onUserFollowerCreated = functions.firestore
  .document(`${COLLECTIONS.users}/{uid}/${SUBCOLLECTIONS.followers}/{followerUid}`)
  .onCreate(async (_snap, context) => {
    const { uid, followerUid } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Follower added', { uid, followerUid, eventId });
      await reconcileUserFollowersCount(db, uid);
    } catch (error) {
      functions.logger.error('Failed to reconcile followersCount on create', {
        uid,
        followerUid,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    if (uid === followerUid) {
      return;
    }

    try {
      const [blockedByTarget, blockedByFollower] = await Promise.all([
        db.doc(`${COLLECTIONS.users}/${uid}/${SUBCOLLECTIONS.blockedUsers}/${followerUid}`).get(),
        db.doc(`${COLLECTIONS.users}/${followerUid}/${SUBCOLLECTIONS.blockedUsers}/${uid}`).get(),
      ]);
      if (blockedByTarget.exists || blockedByFollower.exists) {
        functions.logger.info('Skipping follow notification due to block', {
          uid,
          followerUid,
          blockedByTarget: blockedByTarget.exists,
          blockedByFollower: blockedByFollower.exists,
        });
        return;
      }

      const followerSnap = await db.doc(`${COLLECTIONS.usersPublic}/${followerUid}`).get();
      const followerData = followerSnap.exists ? followerSnap.data() : null;
      const fromUserName =
        typeof followerData?.displayName === 'string' ? followerData.displayName : null;
      const fromUserPhoto =
        typeof followerData?.photoURL === 'string' ? followerData.photoURL : null;

      const notificationRef = db.doc(`${COLLECTIONS.notifications}/follow_${eventId}`);
      await notificationRef.set(
        {
          type: 'follow',
          toUid: uid,
          fromUid: followerUid,
          fromUserName,
          fromUserPhoto,
          postId: null,
          postSnippet: null,
          commentText: null,
          createdAt: FieldValue.serverTimestamp(),
          read: false,
        },
        { merge: true },
      );
    } catch (error) {
      functions.logger.error('Failed to create follow notification', {
        uid,
        followerUid,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

export const onUserFollowerDeleted = functions.firestore
  .document(`${COLLECTIONS.users}/{uid}/${SUBCOLLECTIONS.followers}/{followerUid}`)
  .onDelete(async (_snap, context) => {
    const { uid, followerUid } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Follower removed', { uid, followerUid, eventId });
      await reconcileUserFollowersCount(db, uid);
    } catch (error) {
      functions.logger.error('Failed to reconcile followersCount on delete', {
        uid,
        followerUid,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

export const onUserFollowingCreated = functions.firestore
  .document(`${COLLECTIONS.users}/{uid}/${SUBCOLLECTIONS.following}/{targetUid}`)
  .onCreate(async (_snap, context) => {
    const { uid, targetUid } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Following added', { uid, targetUid, eventId });
      await reconcileUserFollowingCount(db, uid);
    } catch (error) {
      functions.logger.error('Failed to reconcile followingCount on create', {
        uid,
        targetUid,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

export const onUserFollowingDeleted = functions.firestore
  .document(`${COLLECTIONS.users}/{uid}/${SUBCOLLECTIONS.following}/{targetUid}`)
  .onDelete(async (_snap, context) => {
    const { uid, targetUid } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Following removed', { uid, targetUid, eventId });
      await reconcileUserFollowingCount(db, uid);
    } catch (error) {
      functions.logger.error('Failed to reconcile followingCount on delete', {
        uid,
        targetUid,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

export const onFollowRequestUpdated = functions.firestore
  .document(`${COLLECTIONS.followRequests}/{requestId}`)
  .onUpdate(async (change, context) => {
    const before = change.before.data() || {};
    const after = change.after.data() || {};
    const eventId = context.eventId;

    if (before.status === after.status || after.status !== 'accepted') {
      return;
    }

    const fromUid = after.fromUid as string | undefined;
    const toUid = after.toUid as string | undefined;
    if (!fromUid || !toUid) {
      functions.logger.warn('Follow request missing UIDs', { requestId: context.params.requestId });
      return;
    }

    try {
      const outcome = await acceptFollowRequestInTransaction(db, fromUid, toUid);
      if (outcome !== 'accepted') {
        functions.logger.info('Skipped follow edges on request acceptance', {
          requestId: context.params.requestId,
          fromUid,
          toUid,
          outcome,
          eventId,
        });
        if (outcome === 'blocked') {
          await change.after.ref.delete().catch(() => undefined);
        }
      }
    } catch (error) {
      functions.logger.error('Failed to accept follow request', {
        fromUid,
        toUid,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

export const onUserBlockedCreated = functions.firestore
  .document(`${COLLECTIONS.users}/{uid}/${SUBCOLLECTIONS.blockedUsers}/{blockedUid}`)
  .onCreate(async (_snap, context) => {
    const { uid, blockedUid } = context.params;
    const eventId = context.eventId;

    try {
      await cleanupFollowStateOnBlock(db, uid, blockedUid);
    } catch (error) {
      functions.logger.error('Failed to clean up follow state on block', {
        uid,
        blockedUid,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

// ==========================================================
// 📈 GROUP MEMBER COUNTERS (Current-state Reconciliation)
// ==========================================================

/**
 * Reconcile memberCount and group conversation membership when a user joins a group
 * Trigger: onCreate groups/{groupId}/members/{userId}
 */
export const onGroupMemberCreated = functions.firestore
  .document(`${COLLECTIONS.groups}/{groupId}/${SUBCOLLECTIONS.members}/{userId}`)
  .onCreate(async (_snap, context) => {
    const { groupId, userId } = context.params;
    const eventId = context.eventId;

    functions.logger.info('Member joined group', {
      groupId,
      userId,
      eventId,
    });

    try {
      await reconcileGroupMemberCount(db, groupId);
      functions.logger.info('Member count reconciled', { groupId, eventId });
    } catch (error) {
      functions.logger.error('Failed to reconcile member count on create', {
        groupId,
        userId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    try {
      await ensureGroupConversationForMember(groupId, userId);
    } catch (error) {
      functions.logger.error('Failed to ensure group conversation member', {
        groupId,
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Reconcile memberCount and group conversation membership when a user leaves a group
 * Trigger: onDelete groups/{groupId}/members/{userId}
 */
export const onGroupMemberDeleted = functions.firestore
  .document(`${COLLECTIONS.groups}/{groupId}/${SUBCOLLECTIONS.members}/{userId}`)
  .onDelete(async (_snap, context) => {
    const { groupId, userId } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Member left group', { groupId, userId, eventId });
      await reconcileGroupMemberCount(db, groupId);
      functions.logger.info('Member count reconciled on delete', { groupId, eventId });
    } catch (error) {
      functions.logger.error('Failed to reconcile member count on delete', {
        groupId,
        userId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    try {
      const conversationId = `grp_${groupId}`;
      await db
        .doc(`${COLLECTIONS.conversations}/${conversationId}/${SUBCOLLECTIONS.members}/${userId}`)
        .delete();
    } catch (error) {
      functions.logger.error('Failed to remove group conversation member', {
        groupId,
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

async function ensureGroupConversationForMember(groupId: string, uid: string): Promise<void> {
  const conversationId = `grp_${groupId}`;
  const groupRef = db.doc(`${COLLECTIONS.groups}/${groupId}`);
  const groupMemberRef = db.doc(
    `${COLLECTIONS.groups}/${groupId}/${SUBCOLLECTIONS.members}/${uid}`,
  );
  const convRef = db.doc(`${COLLECTIONS.conversations}/${conversationId}`);
  const memberRef = db.doc(
    `${COLLECTIONS.conversations}/${conversationId}/${SUBCOLLECTIONS.members}/${uid}`,
  );

  await db.runTransaction(async (tx) => {
    const [groupSnap, groupMemberSnap, convSnap, memberSnap] = await Promise.all([
      tx.get(groupRef),
      tx.get(groupMemberRef),
      tx.get(convRef),
      tx.get(memberRef),
    ]);

    // Never recreate a group conversation after the group was deleted or the user left.
    if (!groupSnap.exists || !groupMemberSnap.exists) {
      return;
    }

    if (!convSnap.exists) {
      tx.create(convRef, {
        type: 'group',
        groupId,
        lastMessage: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      const data = convSnap.data() || {};
      const updates: Record<string, unknown> = {};
      if (data.type !== 'group') {
        updates.type = 'group';
      }
      if (data.groupId !== groupId) {
        updates.groupId = groupId;
      }
      if (Object.keys(updates).length > 0) {
        updates.updatedAt = FieldValue.serverTimestamp();
        tx.set(convRef, updates, { merge: true });
      }
    }

    if (!memberSnap.exists) {
      tx.create(memberRef, {
        uid,
        role: 'member',
        joinedAt: FieldValue.serverTimestamp(),
        lastReadClientAt: Date.now(),
        lastReadAt: FieldValue.serverTimestamp(),
        muted: false,
      });
    }
  });
}

// ==========================================================
// ❤️ POST LIKE COUNTERS (Current-state Reconciliation)
// ==========================================================

/**
 * Reconcile current likes and applied karma after a like is created
 * Trigger: onCreate posts/{postId}/likes/{userId}
 */
export const onPostLikeCreated = functions
  .runWith({ failurePolicy: true })
  .firestore.document(`${COLLECTIONS.posts}/{postId}/${SUBCOLLECTIONS.likes}/{userId}`)
  .onCreate(async (snap, context) => {
    const { postId, userId } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Post liked', { postId, userId, eventId });

      await reconcilePostLikes(db, postId);

      functions.logger.info('Like processed (post + karma)', { postId, eventId });
    } catch (error) {
      functions.logger.error('Failed to process like', {
        postId,
        userId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  });

/**
 * Reconcile current likes and applied karma after a like is deleted
 * Trigger: onDelete posts/{postId}/likes/{userId}
 */
export const onPostLikeDeleted = functions
  .runWith({ failurePolicy: true })
  .firestore.document(`${COLLECTIONS.posts}/{postId}/${SUBCOLLECTIONS.likes}/{userId}`)
  .onDelete(async (snap, context) => {
    const { postId, userId } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Post unliked', { postId, userId, eventId });

      await reconcilePostLikes(db, postId);

      functions.logger.info('Unlike processed (post + karma)', { postId, eventId });
    } catch (error) {
      functions.logger.error('Failed to process unlike', {
        postId,
        userId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  });

/**
 * Reconcile commentCount/commentsCount from current comments after creation.
 * Trigger: onCreate posts/{postId}/comments/{commentId}
 */
export const onPostCommentCreated = functions
  .runWith({ failurePolicy: true })
  .firestore.document(`${COLLECTIONS.posts}/{postId}/${SUBCOLLECTIONS.comments}/{commentId}`)
  .onCreate(async (snap, context) => {
    const { postId, commentId } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Post comment created', { postId, commentId, eventId });
      await reconcilePostComments(db, postId);
      functions.logger.info('Post comment counter reconciled', { postId, eventId });
    } catch (error) {
      functions.logger.error('Failed to reconcile post comment counter', {
        postId,
        commentId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }

    const comment = snap.data() ?? {};
    if (!Array.isArray(comment.mentions) || comment.mentions.length === 0) return;
    try {
      const post = await db.doc(`${COLLECTIONS.posts}/${postId}`).get();
      if (!post.exists || typeof comment.authorId !== 'string') return;
      const notified = await notifyMentions(db, {
        postId,
        commentId,
        fromUid: comment.authorId,
        mentions: comment.mentions,
        post: post.data() ?? {},
      });
      functions.logger.info('Comment mentions notified', {
        postId,
        commentId,
        count: notified.length,
      });
    } catch (error) {
      functions.logger.error('Failed to notify comment mentions', {
        postId,
        commentId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Reconcile commentCount/commentsCount from current comments after deletion.
 * Trigger: onDelete posts/{postId}/comments/{commentId}
 */
export const onPostCommentDeleted = functions
  .runWith({ failurePolicy: true })
  .firestore.document(`${COLLECTIONS.posts}/{postId}/${SUBCOLLECTIONS.comments}/{commentId}`)
  .onDelete(async (_snap, context) => {
    const { postId, commentId } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Post comment deleted', { postId, commentId, eventId });
      await reconcilePostComments(db, postId);
      functions.logger.info('Post comment counter reconciled', { postId, eventId });
    } catch (error) {
      functions.logger.error('Failed to reconcile post comment counter', {
        postId,
        commentId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  });

/**
 * Reconcile likesCount when a user likes an Arena debate
 * Trigger: onCreate arenaDebates/{debateId}/likes/{uid}
 */
export const onArenaDebateLikeCreated = functions.firestore
  .document(`${COLLECTIONS.arenaDebates}/{debateId}/${SUBCOLLECTIONS.likes}/{uid}`)
  .onCreate(async (_snap, context) => {
    const { debateId, uid } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Arena debate liked', { debateId, uid, eventId });

      await reconcileArenaDebateLikeCount(db, debateId);

      functions.logger.info('Arena debate like reconciled', { debateId, eventId });
    } catch (error) {
      functions.logger.error('Failed to process arena debate like', {
        debateId,
        uid,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Reconcile likesCount when a user removes like from an Arena debate
 * Trigger: onDelete arenaDebates/{debateId}/likes/{uid}
 */
export const onArenaDebateLikeDeleted = functions.firestore
  .document(`${COLLECTIONS.arenaDebates}/{debateId}/${SUBCOLLECTIONS.likes}/{uid}`)
  .onDelete(async (_snap, context) => {
    const { debateId, uid } = context.params;
    const eventId = context.eventId;

    try {
      functions.logger.info('Arena debate unliked', { debateId, uid, eventId });

      await reconcileArenaDebateLikeCount(db, debateId);

      functions.logger.info('Arena debate unlike reconciled', { debateId, eventId });
    } catch (error) {
      functions.logger.error('Failed to process arena debate unlike', {
        debateId,
        uid,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

// ==========================================================
// 🧹 CASCADE CLEANUP (Safe - Won't Trigger Decrements)
// ==========================================================

/**
 * Clean up subcollections when a group is deleted
 * Prevents orphaned data
 * Trigger: onDelete groups/{groupId}
 */
export const onGroupDeleted = functions.firestore
  .document(`${COLLECTIONS.groups}/{groupId}`)
  .onDelete(async (snap, context) => {
    const { groupId } = context.params;
    const ownerId = snap.data()?.ownerId;

    functions.logger.info('Group deleted, cleaning up members, requests, chat, and storage', {
      groupId,
    });

    try {
      const membersDeleted = await cleanupDeletedGroupMembersAndMemberships(db, groupId, ownerId);
      functions.logger.info('Group members and memberships cleaned up', {
        groupId,
        membersDeleted,
      });
    } catch (error) {
      functions.logger.error('Failed to clean up group members', {
        groupId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    try {
      const requestsDeleted = await cleanupDeletedGroupJoinRequests(db, groupId);
      functions.logger.info('Group join requests cleaned up', {
        groupId,
        requestsDeleted,
      });
    } catch (error) {
      functions.logger.error('Failed to clean up group join requests', {
        groupId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const conversationId = `grp_${groupId}`;
    try {
      await db.recursiveDelete(db.doc(`${COLLECTIONS.conversations}/${conversationId}`));
      functions.logger.info('Group conversation cleaned up', { groupId, conversationId });
    } catch (error) {
      functions.logger.error('Failed to clean up group conversation', {
        groupId,
        conversationId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const bucket = admin.storage().bucket();
    const prefixes = [storagePrefix('conversationAttachment', { conversationId })];
    if (typeof ownerId === 'string' && ownerId.length > 0 && !ownerId.includes('/')) {
      prefixes.push(storagePrefix('groupIcon', { userId: ownerId, groupId }));
    }

    for (const prefix of prefixes) {
      try {
        await bucket.deleteFiles({ prefix, force: true });
      } catch (error) {
        functions.logger.warn('Failed to clean up group storage prefix', {
          groupId,
          prefix,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  });

/**
 * Clean up story media in Storage when a story document is deleted
 * (owner delete, moderation removal, or Firestore TTL expiration).
 * Trigger: onDelete stories/{storyId}
 */
export const onStoryDeleted = functions.firestore
  .document(`${COLLECTIONS.stories}/{storyId}`)
  .onDelete(async (snap, context) => {
    const { storyId } = context.params;
    const data = (snap.data() || {}) as Record<string, unknown>;

    try {
      const filesDeleted = await cleanupDeletedStoryMedia(admin.storage().bucket(), storyId, data);
      functions.logger.info('Story storage media cleaned up', { storyId, filesDeleted });
    } catch (error) {
      functions.logger.warn('Failed to clean up story storage media', {
        storyId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Clean up subcollections when an event is deleted
 * Trigger: onDelete events/{eventId}
 */
export const onEventDeleted = functions.firestore
  .document(`${COLLECTIONS.events}/{eventId}`)
  .onDelete(async (snap, context) => {
    const { eventId } = context.params;

    try {
      functions.logger.info('Event deleted, cleaning up attendees', { eventId });

      const attendeesRef = db.collection(
        `${COLLECTIONS.events}/${eventId}/${SUBCOLLECTIONS.attendees}`,
      );
      try {
        await db.recursiveDelete(attendeesRef);
        functions.logger.info('Deleted event attendees subcollection', { eventId });
      } catch (error) {
        functions.logger.error('Failed to delete event attendees subcollection', {
          eventId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } catch (error) {
      functions.logger.error('Failed to clean up event attendees', {
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Reconcile postsCount when a post is created (unfinished uploads do not count).
 * Trigger: onCreate posts/{postId}
 */
export const onPostCreated = functions
  .runWith({ failurePolicy: true })
  .firestore.document(`${COLLECTIONS.posts}/{postId}`)
  .onCreate(async (snap, context) => {
    const { postId } = context.params;
    const eventId = context.eventId;
    const data = snap.data();
    const authorId = data?.authorId as string | undefined;

    if (!authorId) {
      functions.logger.warn('Post created without authorId', { postId });
      return;
    }

    try {
      functions.logger.info('Post created', { postId, authorId, eventId });
      await reconcileUserPostCount(db, authorId);
    } catch (error) {
      functions.logger.error('Failed to reconcile postsCount on create', {
        postId,
        authorId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }

    if (data?.status === ABANDONED_POST_STATUS) {
      return;
    }

    try {
      await moderatePostContent(postId, data as Record<string, unknown>, eventId);
    } catch (error) {
      functions.logger.error('Failed to moderate post content', {
        postId,
        authorId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    // Uploads start as 'uploading'; onPostUpdatedCount notifies when they become ready.
    if (isPublishedPost(data)) await notifyPostMentions(postId, data, eventId);
  });

async function notifyPostMentions(
  postId: string,
  data: DocumentData,
  eventId: string,
): Promise<void> {
  if (!Array.isArray(data.mentions) || data.mentions.length === 0) return;
  if (typeof data.authorId !== 'string') return;
  try {
    const notified = await notifyMentions(db, {
      postId,
      commentId: null,
      fromUid: data.authorId,
      mentions: data.mentions,
      post: data,
    });
    functions.logger.info('Post mentions notified', { postId, count: notified.length });
  } catch (error) {
    functions.logger.error('Failed to notify post mentions', {
      postId,
      eventId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Reconcile publication status transitions, including successful upload retries. */
export const onPostUpdatedCount = functions
  .runWith({ failurePolicy: true })
  .firestore.document(`${COLLECTIONS.posts}/{postId}`)
  .onUpdate(async (change, context) => {
    const before = change.before.data();
    const after = change.after.data();
    if (before.status === after.status && before.authorId === after.authorId) return;
    const authors = new Set([before.authorId, after.authorId]);
    for (const authorId of authors) {
      if (typeof authorId === 'string' && authorId) await reconcileUserPostCount(db, authorId);
    }
    if (!isPublishedPost(before) && isPublishedPost(after)) {
      await notifyPostMentions(context.params.postId, after, context.eventId);
    }
  });

/**
 * Moderate post edits to prevent bypassing create-time moderation.
 * Trigger: onUpdate posts/{postId}
 */
export const onPostUpdatedModeration = functions.firestore
  .document(`${COLLECTIONS.posts}/{postId}`)
  .onUpdate(async (change, context) => {
    const { postId } = context.params;
    const eventId = context.eventId;
    const before = change.before.data() || {};
    const after = change.after.data() || {};

    if (after.status === ABANDONED_POST_STATUS) {
      return;
    }

    const textChanged =
      before.text !== after.text ||
      before.content !== after.content ||
      before.title !== after.title;
    if (!textChanged) {
      return;
    }

    try {
      await moderatePostContent(
        postId,
        after as Record<string, unknown>,
        eventId,
        before as Record<string, unknown>,
      );
    } catch (error) {
      functions.logger.error('Failed to moderate updated post content', {
        postId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Clean up subcollections and media when a post is deleted
 * - Deletes all media files from Storage
 * - Deletes likes subcollection (using recursiveDelete for >500 docs)
 * - Deletes comments subcollection (future-proofing)
 * Trigger: onDelete posts/{postId}
 */
export const onPostDeleted = functions
  .runWith({ failurePolicy: true })
  .firestore.document(`${COLLECTIONS.posts}/{postId}`)
  .onDelete(async (snap, context) => {
    const { postId } = context.params;
    const eventId = context.eventId;
    const data = snap.data();
    const authorId = data?.authorId as string | undefined;

    if (authorId) {
      try {
        await reconcileUserPostCount(db, authorId);
      } catch (error) {
        functions.logger.error('Failed to reconcile postsCount on delete', {
          postId,
          authorId,
          eventId,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    }

    if (data?.status === ABANDONED_POST_STATUS) {
      return;
    }

    if (data && isUnfinishedPostStatus(data.status)) {
      const reserved = await reserveDeletedUnfinishedPost(db, postId, data);
      if (reserved) {
        await cleanupAbandonedPostUploads(db, admin.storage().bucket(), { limit: 10 });
      }
      return;
    }

    try {
      functions.logger.info('Post deleted, cleaning up', { postId });

      // 1. Delete media files from Storage
      const media = (data?.media || []) as Array<{
        path: string;
        url?: string;
        contentType?: string;
      }>;
      if (media.length > 0) {
        const bucket = admin.storage().bucket();
        const deletePromises = media.map(async (item) => {
          const mediaUrl = typeof item.url === 'string' ? item.url : '';
          const looksLikeExternalYouTube =
            item.path.includes('/videos/youtube-') ||
            mediaUrl.includes('youtube.com/') ||
            mediaUrl.includes('youtu.be/') ||
            mediaUrl.includes('youtube-nocookie.com/');
          if (looksLikeExternalYouTube) {
            functions.logger.info('Skipping external YouTube media cleanup', {
              path: item.path,
            });
            return;
          }

          try {
            await bucket.file(item.path).delete();
            functions.logger.info('Deleted media file', { path: item.path });
          } catch (error) {
            functions.logger.warn('Failed to delete media file (may not exist)', {
              path: item.path,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        });
        await Promise.all(deletePromises);
      }

      // 2. Delete likes subcollection (handles >500 docs with recursiveDelete)
      const likesRef = db.collection(`${COLLECTIONS.posts}/${postId}/${SUBCOLLECTIONS.likes}`);
      try {
        await db.recursiveDelete(likesRef);
        functions.logger.info('Deleted likes subcollection', { postId });
      } catch (error) {
        functions.logger.error('Failed to delete likes subcollection', {
          postId,
          error: error instanceof Error ? error.message : String(error),
        });
      }

      // 3. Delete comments subcollection (future-proofing)
      const commentsRef = db.collection(
        `${COLLECTIONS.posts}/${postId}/${SUBCOLLECTIONS.comments}`,
      );
      try {
        await db.recursiveDelete(commentsRef);
        functions.logger.info('Deleted comments subcollection', { postId });
      } catch (error) {
        functions.logger.error('Failed to delete comments subcollection', {
          postId,
          error: error instanceof Error ? error.message : String(error),
        });
      }

      functions.logger.info('Post cleanup complete', {
        postId,
        mediaCount: media.length,
      });
    } catch (error) {
      functions.logger.error('Failed to clean up post', {
        postId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Retire stale unfinished post uploads (>7 days without Storage activity) and
 * purge their Storage objects in two passes without touching accepted posts.
 */
export const cleanupAbandonedPosts = functions
  .runWith({ timeoutSeconds: 300, memory: '256MB' })
  .pubsub.schedule('every 6 hours')
  .onRun(async () => {
    const report = await cleanupAbandonedPostUploads(db, admin.storage().bucket());
    functions.logger.info('Completed abandoned post upload cleanup', report);
    return null;
  });

/**
 * Moderate comments right after creation.
 * Trigger: onCreate posts/{postId}/comments/{commentId}
 */
export const onPostCommentCreatedModeration = functions.firestore
  .document(`${COLLECTIONS.posts}/{postId}/${SUBCOLLECTIONS.comments}/{commentId}`)
  .onCreate(async (snap, context) => {
    const { postId, commentId } = context.params;
    const eventId = context.eventId;
    const commentData = snap.data() || {};

    try {
      await moderateCommentContent({
        postId,
        commentId,
        eventId,
        commentData: commentData as Record<string, unknown>,
      });
    } catch (error) {
      functions.logger.error('Failed to moderate comment content', {
        postId,
        commentId,
        eventId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Flag profile names and bios that use blocked terms.
 * Trigger: onWrite users/{uid}
 */
export const onUserProfileWrittenModeration = functions.firestore
  .document(`${COLLECTIONS.users}/{uid}`)
  .onWrite(async (change, context) => {
    if (!change.after.exists) {
      return;
    }
    const { uid } = context.params;
    const before = change.before.exists ? change.before.data() || {} : null;
    const after = change.after.data() || {};
    if (!fieldsChanged(before, after, PROFILE_MODERATED_FIELDS)) {
      return;
    }

    try {
      await flagProfileOrGroupText({
        source: 'profile',
        sourceId: uid,
        ownerId: uid,
        texts: stringFields(after, PROFILE_MODERATED_FIELDS),
        previousTexts: before ? stringFields(before, PROFILE_MODERATED_FIELDS) : null,
        conversationId: null,
        eventId: context.eventId,
      });
    } catch (error) {
      functions.logger.error('Failed to moderate profile text', {
        uid,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Flag group names and descriptions that use blocked terms.
 * Trigger: onWrite groups/{groupId}
 */
export const onGroupWrittenModeration = functions.firestore
  .document(`${COLLECTIONS.groups}/{groupId}`)
  .onWrite(async (change, context) => {
    if (!change.after.exists) {
      return;
    }
    const { groupId } = context.params;
    const before = change.before.exists ? change.before.data() || {} : null;
    const after = change.after.data() || {};
    if (!fieldsChanged(before, after, GROUP_MODERATED_FIELDS)) {
      return;
    }

    try {
      await flagProfileOrGroupText({
        source: 'group',
        sourceId: groupId,
        ownerId: typeof after.ownerId === 'string' ? after.ownerId : 'unknown_user',
        texts: stringFields(after, GROUP_MODERATED_FIELDS),
        previousTexts: before ? stringFields(before, GROUP_MODERATED_FIELDS) : null,
        conversationId: `grp_${groupId}`,
        eventId: context.eventId,
      });
    } catch (error) {
      functions.logger.error('Failed to moderate group text', {
        groupId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Remove chat messages that use severe terms, like posts and comments, and open a report.
 * Profanity in private messages is left alone: the other person can report or block.
 * Trigger: onCreate conversations/{conversationId}/messages/{messageId}
 */
export const onMessageCreatedModeration = functions.firestore
  .document(`${COLLECTIONS.conversations}/{conversationId}/${SUBCOLLECTIONS.messages}/{messageId}`)
  .onCreate(async (snap, context) => {
    const { conversationId, messageId } = context.params;
    const data = snap.data() || {};
    const moderation = moderateUserText(stringFields(data, ['text']));
    if (!moderation.blocked) {
      return;
    }

    try {
      const claimed = await claimModerationEvent(context.eventId);
      if (!claimed) {
        return;
      }

      await upsertAutoModerationReport({
        source: 'message',
        sourceId: `${conversationId}_${messageId}`,
        postId: null,
        authorId: typeof data.senderId === 'string' ? data.senderId : 'unknown_user',
        matchedTerms: moderation.matchedTerms,
        removed: true,
        conversationId: messageReportKey(conversationId, messageId),
      });

      await deleteMessageMedia(admin.storage().bucket(), conversationId, messageId, data);
      await snap.ref.delete();
      await clearLastMessagePreview(db, conversationId, data);

      functions.logger.warn('Message removed by auto moderation', {
        conversationId,
        messageId,
        matchedTerms: moderation.matchedTerms,
      });
    } catch (error) {
      functions.logger.error('Failed to moderate message', {
        conversationId,
        messageId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

// ==========================================================
// PUSH ALERTS
// ==========================================================

/**
 * The bell's activity (likes, comments, mentions, follows) as a push alert to the recipient's
 * devices. Best effort and never retried, so nobody gets the same alert twice.
 * Trigger: onCreate notifications/{notificationId}
 */
export const onNotificationCreatedPush = functions.firestore
  .document(`${COLLECTIONS.notifications}/{notificationId}`)
  .onCreate(async (snap, context) => {
    try {
      const sent = await pushActivity(db, () => admin.messaging(), snap.data() ?? {});
      if (sent > 0) {
        functions.logger.info('Activity push sent', {
          notificationId: context.params.notificationId,
          devices: sent,
        });
      }
    } catch (error) {
      functions.logger.error('Failed to send activity push', {
        notificationId: context.params.notificationId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * A chat message as a push alert to the other members (not muted, no block). Messages that
 * auto moderation removes (onMessageCreatedModeration) send nothing.
 * Trigger: onCreate conversations/{conversationId}/messages/{messageId}
 */
export const onMessageCreatedPush = functions.firestore
  .document(`${COLLECTIONS.conversations}/{conversationId}/${SUBCOLLECTIONS.messages}/{messageId}`)
  .onCreate(async (snap, context) => {
    const { conversationId, messageId } = context.params;
    const message = snap.data() ?? {};
    if (moderateUserText(stringFields(message, ['text'])).blocked) return;
    try {
      const sent = await pushMessage(db, () => admin.messaging(), { conversationId, message });
      if (sent > 0) {
        functions.logger.info('Message push sent', { conversationId, messageId, devices: sent });
      }
    } catch (error) {
      functions.logger.error('Failed to send message push', {
        conversationId,
        messageId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

// ==========================================================
// TRUST & SAFETY - REPORT QUEUE
// ==========================================================

export const onReportCreatedQueue = functions.firestore
  .document(`${COLLECTIONS.reports}/{reportId}`)
  .onCreate(async (snap, context) => {
    const { reportId } = context.params;
    const data = snap.data() || {};

    const reporterUid = typeof data.reporterUid === 'string' ? data.reporterUid : null;
    const reportedUid = typeof data.reportedUid === 'string' ? data.reportedUid : null;
    const reason = typeof data.reason === 'string' ? data.reason : 'other';
    const details = typeof data.details === 'string' ? data.details : null;
    const conversationId = typeof data.conversationId === 'string' ? data.conversationId : null;
    const status = typeof data.status === 'string' ? data.status : 'open';
    const source = inferQueueSource(reporterUid);
    const targetType = inferReportTargetType(conversationId, reportedUid, data.source);
    const priority = inferQueuePriority(reason, data.autoAction);

    try {
      await db.doc(`${COLLECTIONS.moderationQueue}/${reportId}`).set(
        {
          reportId,
          reportPath: `${COLLECTIONS.reports}/${reportId}`,
          reporterUid,
          reportedUid,
          reason,
          details,
          conversationId,
          status: status === 'open' ? 'pending' : status,
          source,
          targetType,
          priority,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      functions.logger.info('Report queued for moderation', {
        reportId,
        source,
        targetType,
        priority,
      });
    } catch (error) {
      functions.logger.error('Failed to queue report for moderation', {
        reportId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Delete owned collection files when a collection item is deleted.
 * Validates the storagePath stays strictly inside `collections/{uid}/{collectionId}/`.
 * Trigger: onDelete users/{uid}/collections/{collectionId}/items/{itemId}
 */
export const onCollectionItemDeleted = functions.firestore
  .document(
    `${COLLECTIONS.users}/{uid}/${SUBCOLLECTIONS.collections}/{collectionId}/${SUBCOLLECTIONS.items}/{itemId}`,
  )
  .onDelete(async (snap, context) => {
    const { uid, collectionId, itemId } = context.params;
    const data = (snap.data() || {}) as Record<string, unknown>;

    try {
      const deleted = await cleanupDeletedCollectionItemMedia(
        admin.storage().bucket(),
        uid,
        collectionId,
        data,
      );
      if (deleted) {
        functions.logger.info('Deleted collection item storage file', {
          uid,
          collectionId,
          itemId,
        });
      }
    } catch (error) {
      functions.logger.warn('Failed to delete collection file (may not exist)', {
        uid,
        collectionId,
        itemId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Reconcile collection.itemCount whenever a collection item is created or deleted.
 * Trigger: onWrite users/{uid}/collections/{collectionId}/items/{itemId}
 */
export const onCollectionItemWritten = functions.firestore
  .document(
    `${COLLECTIONS.users}/{uid}/${SUBCOLLECTIONS.collections}/{collectionId}/${SUBCOLLECTIONS.items}/{itemId}`,
  )
  .onWrite(async (_change, context) => {
    const { uid, collectionId, itemId } = context.params;

    try {
      await reconcileCollectionItemCount(db, uid, collectionId);
    } catch (error) {
      functions.logger.error('Failed to reconcile collection itemCount', {
        uid,
        collectionId,
        itemId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * Clean up remaining collection items and owned Storage files when a collection is deleted.
 * Trigger: onDelete users/{uid}/collections/{collectionId}
 */
export const onCollectionDeleted = functions.firestore
  .document(`${COLLECTIONS.users}/{uid}/${SUBCOLLECTIONS.collections}/{collectionId}`)
  .onDelete(async (_snap, context) => {
    const { uid, collectionId } = context.params;

    try {
      const result = await cleanupDeletedCollection(
        db,
        admin.storage().bucket(),
        uid,
        collectionId,
      );
      functions.logger.info('Deleted collection items and media', {
        uid,
        collectionId,
        ...result,
      });
    } catch (error) {
      functions.logger.error('Failed to clean up deleted collection', {
        uid,
        collectionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

// ==========================================================
// MESSAGE SENDER METADATA SYNC
// ==========================================================

/**
 * Update recent messages when a user changes their public profile
 * Trigger: onUpdate users_public/{uid}
 */
export const onUserPublicProfileUpdated = functions.firestore
  .document(`${COLLECTIONS.usersPublic}/{uid}`)
  .onUpdate(async (change, context) => {
    const { uid } = context.params;
    const before = change.before.data() || {};
    const after = change.after.data() || {};

    const nameChanged = before.displayName !== after.displayName;
    const photoChanged = before.photoURL !== after.photoURL;
    if (!nameChanged && !photoChanged) {
      return;
    }

    const senderName = typeof after.displayName === 'string' ? after.displayName : null;
    const senderPhotoURL = typeof after.photoURL === 'string' ? after.photoURL : null;

    try {
      const messagesQuery = db
        .collectionGroup(SUBCOLLECTIONS.messages)
        .where('senderId', '==', uid)
        .orderBy('createdAt', 'desc')
        .limit(500);

      const snapshot = await messagesQuery.get();
      if (snapshot.empty) {
        functions.logger.info('No messages to update for profile change', { uid });
        return;
      }

      const docsToUpdate = snapshot.docs.filter((doc) => {
        const message = doc.data() || {};
        return message.senderName !== senderName || message.senderPhotoURL !== senderPhotoURL;
      });

      if (docsToUpdate.length === 0) {
        functions.logger.info('Message sender metadata already up to date', {
          uid,
          scannedCount: snapshot.size,
        });
        return;
      }

      const batchSize = 400;
      const batchCount = await commitInBatches(docsToUpdate, batchSize, (batch, doc) => {
        batch.update(doc.ref, {
          senderName,
          senderPhotoURL,
          senderUpdatedAt: FieldValue.serverTimestamp(),
        });
      });

      functions.logger.info('Updated message sender metadata', {
        uid,
        scannedCount: snapshot.size,
        updatedCount: docsToUpdate.length,
        batchCount,
      });
    } catch (error) {
      functions.logger.error('Failed to update message sender metadata', {
        uid,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

// ==========================================================
// FRIEND INDEX (Stories visibility)
// ==========================================================

export const onFriendRequestWrite = functions.firestore
  .document(`${COLLECTIONS.friendRequests}/{requestId}`)
  .onWrite(async (change) => {
    const after = change.after.exists ? change.after.data() : null;
    const before = change.before.exists ? change.before.data() : null;

    const fromUid = (after?.fromUid ?? before?.fromUid) as string | undefined;
    const toUid = (after?.toUid ?? before?.toUid) as string | undefined;
    if (!fromUid || !toUid) {
      return;
    }

    const wasAccepted = before?.status === 'accepted';
    const isAccepted = after?.status === 'accepted';

    const fromRef = db.doc(`${COLLECTIONS.users}/${fromUid}/${SUBCOLLECTIONS.friends}/${toUid}`);
    const toRef = db.doc(`${COLLECTIONS.users}/${toUid}/${SUBCOLLECTIONS.friends}/${fromUid}`);

    try {
      if (isAccepted) {
        const [firstBlockedSnap, secondBlockedSnap] = await Promise.all([
          db.doc(`${COLLECTIONS.users}/${fromUid}/${SUBCOLLECTIONS.blockedUsers}/${toUid}`).get(),
          db.doc(`${COLLECTIONS.users}/${toUid}/${SUBCOLLECTIONS.blockedUsers}/${fromUid}`).get(),
        ]);
        if (firstBlockedSnap.exists || secondBlockedSnap.exists) {
          functions.logger.info('Skipping friend index sync due to block', { fromUid, toUid });
          return;
        }
        const payload = {
          uid: toUid,
          createdAt: FieldValue.serverTimestamp(),
        };
        const reversePayload = {
          uid: fromUid,
          createdAt: FieldValue.serverTimestamp(),
        };
        await Promise.all([
          fromRef.set(payload, { merge: true }),
          toRef.set(reversePayload, { merge: true }),
        ]);
      } else if (wasAccepted && !isAccepted) {
        await Promise.all([fromRef.delete(), toRef.delete()]);
      }
    } catch (error) {
      functions.logger.error('Failed to sync friend index', {
        fromUid,
        toUid,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

const DIRECT_CONVERSATION_PREFIX = 'dm_';

function parseDirectConversationMembers(
  conversationId: string,
  data: Record<string, unknown> | undefined | null,
): string[] {
  const memberIds = Array.isArray(data?.memberIds)
    ? data.memberIds.filter((id: unknown) => typeof id === 'string')
    : [];
  if (memberIds.length === 2) {
    return memberIds;
  }

  if (!conversationId.startsWith(DIRECT_CONVERSATION_PREFIX)) {
    return [];
  }

  const parts = conversationId.slice(DIRECT_CONVERSATION_PREFIX.length).split('_').filter(Boolean);
  return parts.length === 2 ? parts : [];
}

/**
 * Keep per-user direct conversation index in sync
 * Trigger: onWrite conversations/{conversationId}
 */
export const onDirectConversationWrite = functions.firestore
  .document(`${COLLECTIONS.conversations}/{conversationId}`)
  .onWrite(async (change, context) => {
    const { conversationId } = context.params;
    const after = change.after.exists ? change.after.data() : null;
    const before = change.before.exists ? change.before.data() : null;

    if (!after) {
      const memberIds = parseDirectConversationMembers(conversationId, before);
      if (memberIds.length !== 2) {
        return;
      }

      await Promise.all(
        memberIds.map((uid) =>
          db
            .doc(
              `${COLLECTIONS.users}/${uid}/${SUBCOLLECTIONS.directConversations}/${conversationId}`,
            )
            .delete()
            .catch((error) => {
              functions.logger.warn('Failed to delete direct conversation index', {
                conversationId,
                uid,
                error: error instanceof Error ? error.message : String(error),
              });
            }),
        ),
      );
      return;
    }

    const isDirect =
      after.type === 'direct' || conversationId.startsWith(DIRECT_CONVERSATION_PREFIX);
    if (!isDirect) {
      return;
    }

    const memberIds = parseDirectConversationMembers(conversationId, after);
    if (memberIds.length !== 2) {
      functions.logger.warn('Direct conversation missing memberIds', { conversationId });
      return;
    }

    const updatedAt = after.updatedAt ?? FieldValue.serverTimestamp();
    const [firstUid, secondUid] = memberIds;

    const [firstBlockedSnap, secondBlockedSnap] = await Promise.all([
      db.doc(`${COLLECTIONS.users}/${firstUid}/${SUBCOLLECTIONS.blockedUsers}/${secondUid}`).get(),
      db.doc(`${COLLECTIONS.users}/${secondUid}/${SUBCOLLECTIONS.blockedUsers}/${firstUid}`).get(),
    ]);

    if (firstBlockedSnap.exists || secondBlockedSnap.exists) {
      functions.logger.info('Skipping direct conversation index due to block', {
        conversationId,
        firstUid,
        secondUid,
      });
      return;
    }

    await Promise.all([
      db
        .doc(
          `${COLLECTIONS.users}/${firstUid}/${SUBCOLLECTIONS.directConversations}/${conversationId}`,
        )
        .set(
          {
            conversationId,
            otherUid: secondUid,
            type: 'direct',
            updatedAt,
          },
          { merge: true },
        ),
      db
        .doc(
          `${COLLECTIONS.users}/${secondUid}/${SUBCOLLECTIONS.directConversations}/${conversationId}`,
        )
        .set(
          {
            conversationId,
            otherUid: firstUid,
            type: 'direct',
            updatedAt,
          },
          { merge: true },
        ),
    ]);
  });

// ==========================================================
// SESSION MANAGEMENT
// ==========================================================

export const revokeUserSessions = functions.https.onCall(async (_data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Debes iniciar sesion.');
  }

  const uid = context.auth.uid;
  await admin.auth().revokeRefreshTokens(uid);
  return { ok: true };
});

// ==========================================================
// TRUST & SAFETY - MODERATOR ACTIONS (Callable)
// ==========================================================

export { moderationTakeAction } from './moderationActions';

// ==========================================================
// ARENA AI (Callable)
// ==========================================================

export { createDebate, getArenaUsage, getArenaPersonas } from './arena/createDebate';

// ==========================================================
// 🗑️ ACCOUNT DELETION
// ==========================================================

export {
  deleteUserAccount,
  getAccountDeletionStatus,
  onDeletionJobCreated,
  onDeletionJobUpdated,
  requestAccountDeletion,
} from './deleteAccount';
