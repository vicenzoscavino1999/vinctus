import {
  collection,
  endAt,
  getDocs,
  limit,
  orderBy,
  query,
  startAt,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { trackFirestoreRead } from '@/shared/lib/devMetrics';
import { db } from '@/shared/lib/firebase';
import type { AccountVisibility, PublicUserRead } from './users';
import { COLLECTIONS } from '@/shared/lib/firestore/firestoreContract';

/**
 * People who turned off "Aparecer en Buscar y en sugerencias" are skipped here, so
 * each query asks for extra rows to still fill the list after filtering.
 */
const OVERFETCH_FACTOR = 2;
const MAX_FETCH = 60;

const fetchSize = (limitCount: number, extra = 0) =>
  Math.min(MAX_FETCH, limitCount * OVERFETCH_FACTOR + extra);

interface PublicUserRaw {
  username?: string;
  displayName?: string | null;
  photoURL?: string | null;
  accountVisibility?: AccountVisibility;
  showInSearch?: unknown;
}

const toSearchResult = (docSnap: QueryDocumentSnapshot): PublicUserRead | null => {
  const data = docSnap.data() as PublicUserRaw;
  if (data.showInSearch === false) return null;
  return {
    uid: docSnap.id,
    ...(typeof data.username === 'string' && data.username.trim()
      ? { username: data.username.trim() }
      : {}),
    displayName: data.displayName ?? null,
    photoURL: data.photoURL ?? null,
    accountVisibility: data.accountVisibility === 'private' ? 'private' : 'public',
  };
};

const isResult = (value: PublicUserRead | null): value is PublicUserRead => value !== null;

export const searchUsersByDisplayName = async (
  queryText: string,
  limitCount = 10,
): Promise<PublicUserRead[]> => {
  const normalized = queryText.trim().toLowerCase();
  if (!normalized) return [];

  const q = query(
    collection(db, COLLECTIONS.usersPublic),
    orderBy('displayNameLowercase'),
    startAt(normalized),
    endAt(`${normalized}`),
    limit(fetchSize(limitCount)),
  );

  const snapshot = await getDocs(q);
  trackFirestoreRead('firestore.getDocs', snapshot.size);

  return snapshot.docs.map(toSearchResult).filter(isResult).slice(0, limitCount);
};

/**
 * Get recent/suggested users (for initial display on search page)
 * Returns users ordered by most recently updated
 */
export const getRecentUsers = async (
  limitCount = 15,
  excludeUid?: string,
): Promise<PublicUserRead[]> => {
  const q = query(
    collection(db, COLLECTIONS.usersPublic),
    orderBy('updatedAt', 'desc'),
    limit(fetchSize(limitCount, 1)), // One extra in case we need to exclude current user
  );

  const snapshot = await getDocs(q);
  trackFirestoreRead('firestore.getDocs', snapshot.size);

  return snapshot.docs
    .map(toSearchResult)
    .filter(isResult)
    .filter((u) => u.uid !== excludeUid)
    .slice(0, limitCount);
};
