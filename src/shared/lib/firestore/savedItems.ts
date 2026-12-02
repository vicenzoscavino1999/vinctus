import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  writeBatch,
  type FieldValue,
  type Timestamp,
} from 'firebase/firestore';
import { trackFirestoreRead } from '@/shared/lib/devMetrics';
import { db } from '@/shared/lib/firebase';
import { COLLECTIONS, SUBCOLLECTIONS } from '@/shared/lib/firestore/firestoreContract';

export interface SavedPostRead {
  postId: string;
  createdAt: Timestamp;
}

export interface SavedPostWrite {
  postId: string;
  createdAt: FieldValue;
}

export interface SavedCategoryRead {
  categoryId: string;
  createdAt: Timestamp;
}

export interface SavedCategoryWrite {
  categoryId: string;
  createdAt: FieldValue;
}

export interface FollowedCategoryRead {
  categoryId: string;
  createdAt: Timestamp;
}

export interface FollowedCategoryWrite {
  categoryId: string;
  createdAt: FieldValue;
}

export type SavedArenaDebateWinner = 'A' | 'B' | 'draw';

export interface SavedArenaDebateRead {
  debateId: string;
  topic: string;
  personaA: string;
  personaB: string;
  summary: string | null;
  verdictWinner: SavedArenaDebateWinner | null;
  createdAt: Timestamp;
}

export interface SavedArenaDebateWrite {
  debateId: string;
  topic: string;
  personaA: string;
  personaB: string;
  summary: string | null;
  verdictWinner: SavedArenaDebateWinner | null;
  createdAt: FieldValue;
}

/**
 * Save a post
 */
export const savePostWithSync = async (postId: string, uid: string): Promise<void> => {
  const ref = doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.savedPosts, postId);
  await runTransaction(db, async (tx) => {
    const [post, saved] = await Promise.all([
      tx.get(doc(db, COLLECTIONS.posts, postId)),
      tx.get(ref),
    ]);
    if (!post.exists() || (post.data().status && post.data().status !== 'ready')) {
      throw new Error('La publicación ya no está disponible.');
    }
    if (!saved.exists()) tx.set(ref, { postId, createdAt: serverTimestamp() } as SavedPostWrite);
  });
};

/**
 * Unsave a post
 */
export const unsavePostWithSync = async (postId: string, uid: string): Promise<void> => {
  const batch = writeBatch(db);
  batch.delete(doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.savedPosts, postId));
  await batch.commit();
};

/**
 * Check if post is saved
 */
export const isPostSaved = async (postId: string, uid: string): Promise<boolean> => {
  trackFirestoreRead('firestore.getDoc');
  const docSnap = await getDocFromServer(
    doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.savedPosts, postId),
  );
  return docSnap.exists();
};

/**
 * Save a category (idempotent so retries preserve createdAt under strict rules)
 */
export const saveCategoryWithSync = async (categoryId: string, uid: string): Promise<void> => {
  const ref = doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.savedCategories, categoryId);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    return;
  }
  const batch = writeBatch(db);
  batch.set(
    ref,
    {
      categoryId,
      createdAt: serverTimestamp(),
    } as SavedCategoryWrite,
    { merge: false },
  );
  await batch.commit();
};

/**
 * Unsave a category
 */
export const unsaveCategoryWithSync = async (categoryId: string, uid: string): Promise<void> => {
  const batch = writeBatch(db);
  batch.delete(doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.savedCategories, categoryId));
  await batch.commit();
};

/**
 * Check if category is saved
 */
export const isCategorySaved = async (categoryId: string, uid: string): Promise<boolean> => {
  trackFirestoreRead('firestore.getDoc');
  const docSnap = await getDoc(
    doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.savedCategories, categoryId),
  );
  return docSnap.exists();
};

/**
 * Follow a category (idempotent so retries preserve createdAt under strict rules)
 */
export const followCategoryWithSync = async (categoryId: string, uid: string): Promise<void> => {
  const ref = doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.followedCategories, categoryId);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    return;
  }
  const batch = writeBatch(db);
  batch.set(
    ref,
    {
      categoryId,
      createdAt: serverTimestamp(),
    } as FollowedCategoryWrite,
    { merge: false },
  );
  await batch.commit();
};

/**
 * Unfollow a category
 */
export const unfollowCategoryWithSync = async (categoryId: string, uid: string): Promise<void> => {
  const batch = writeBatch(db);
  batch.delete(doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.followedCategories, categoryId));
  await batch.commit();
};

/**
 * Check if category is followed
 */
export const isCategoryFollowed = async (categoryId: string, uid: string): Promise<boolean> => {
  trackFirestoreRead('firestore.getDoc');
  const docSnap = await getDoc(
    doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.followedCategories, categoryId),
  );
  return docSnap.exists();
};

/**
 * Save an Arena debate idempotently (preserves immutable createdAt when already saved).
 */
export const saveArenaDebateWithSync = async (
  debate: Omit<SavedArenaDebateWrite, 'createdAt'>,
  uid: string,
): Promise<void> => {
  const ref = doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.savedArenaDebates, debate.debateId);
  await runTransaction(db, async (tx) => {
    const existing = await tx.get(ref);
    if (existing.exists()) {
      return;
    }
    tx.set(ref, {
      ...debate,
      createdAt: serverTimestamp(),
    } as SavedArenaDebateWrite);
  });
};

/**
 * Unsave an Arena debate
 */
export const unsaveArenaDebateWithSync = async (debateId: string, uid: string): Promise<void> => {
  const batch = writeBatch(db);
  batch.delete(doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.savedArenaDebates, debateId));
  await batch.commit();
};

/**
 * Check if an Arena debate is saved
 */
export const isArenaDebateSaved = async (debateId: string, uid: string): Promise<boolean> => {
  trackFirestoreRead('firestore.getDoc');
  const docSnap = await getDocFromServer(
    doc(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.savedArenaDebates, debateId),
  );
  return docSnap.exists();
};

/**
 * Get saved Arena debates
 */
export const getSavedArenaDebates = async (
  uid: string,
  limitCount: number | null = 20,
): Promise<SavedArenaDebateRead[]> => {
  const q = query(
    collection(db, COLLECTIONS.users, uid, SUBCOLLECTIONS.savedArenaDebates),
    orderBy('createdAt', 'desc'),
    ...(limitCount === null ? [] : [limit(limitCount)]),
  );
  const snapshot = await getDocs(q);
  trackFirestoreRead('firestore.getDocs', snapshot.size);

  return snapshot.docs.map((docSnap) => {
    const data = docSnap.data() as SavedArenaDebateRead;
    return {
      ...data,
      debateId: docSnap.id,
    };
  });
};
