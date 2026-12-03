import {
  collection,
  doc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentSnapshot,
} from 'firebase/firestore';
import { trackFirestoreRead, trackFirestoreWrite } from '@/shared/lib/devMetrics';
import { db } from '@/shared/lib/firebase';
import { COLLECTIONS } from '@/shared/lib/firestore/firestoreContract';

const SMALL_LIST_LIMIT = 50;

const toDate = (value: unknown): Date | undefined => {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return undefined;
};

export type CollaborationStatus = 'open' | 'closed';
export type CollaborationMode = 'virtual' | 'presencial';
export type CollaborationLevel = 'principiante' | 'intermedio' | 'experto';

export type CollaborationAuthorSnapshot = {
  displayName: string;
  photoURL: string | null;
};

export interface CollaborationRead {
  id: string;
  title: string;
  context: string;
  seekingRole: string;
  mode: CollaborationMode;
  location: string | null;
  level: CollaborationLevel;
  topic: string | null;
  tags: string[];
  authorId: string;
  authorSnapshot: CollaborationAuthorSnapshot;
  status: CollaborationStatus;
  createdAt: Date;
  updatedAt: Date;
}

const mapCollaborationDoc = (docSnap: DocumentSnapshot): CollaborationRead => {
  const data = docSnap.data() as Record<string, unknown> | undefined;
  const authorSnapshotData = (data?.authorSnapshot ?? {}) as Record<string, unknown>;
  const createdAt = toDate(data?.createdAt) || new Date();
  const updatedAt = toDate(data?.updatedAt) || createdAt;
  const tags = Array.isArray(data?.tags) ? data?.tags.filter((tag) => typeof tag === 'string') : [];
  const status = data?.status === 'closed' ? 'closed' : 'open';
  const mode = data?.mode === 'presencial' ? 'presencial' : 'virtual';
  const level =
    data?.level === 'experto'
      ? 'experto'
      : data?.level === 'intermedio'
        ? 'intermedio'
        : 'principiante';

  return {
    id: docSnap.id,
    title: typeof data?.title === 'string' ? data.title : '',
    context: typeof data?.context === 'string' ? data.context : '',
    seekingRole: typeof data?.seekingRole === 'string' ? data.seekingRole : '',
    mode,
    location: typeof data?.location === 'string' ? data.location : null,
    level,
    topic: typeof data?.topic === 'string' ? data.topic : null,
    tags: tags as string[],
    authorId: typeof data?.authorId === 'string' ? data.authorId : '',
    authorSnapshot: {
      displayName:
        typeof authorSnapshotData.displayName === 'string'
          ? authorSnapshotData.displayName
          : 'Usuario',
      photoURL:
        typeof authorSnapshotData.photoURL === 'string' ? authorSnapshotData.photoURL : null,
    },
    status,
    createdAt,
    updatedAt,
  };
};

export async function getCollaborations(
  limitCount = 20,
  ownerId?: string,
): Promise<CollaborationRead[]> {
  const q = query(
    collection(db, COLLECTIONS.collaborations),
    orderBy('createdAt', 'desc'),
    limit(limitCount),
  );
  const [recent, own] = await Promise.all([
    getDocs(q),
    ownerId
      ? getDocs(query(collection(db, COLLECTIONS.collaborations), where('authorId', '==', ownerId)))
      : undefined,
  ]);
  trackFirestoreRead('firestore.getDocs', recent.size + (own?.size ?? 0));
  const projects = new Map(
    [...recent.docs, ...(own?.docs ?? [])].map((row) => [row.id, mapCollaborationDoc(row)]),
  );
  return [...projects.values()]
    .filter((item) => item.status === 'open')
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export interface CreateCollaborationInput {
  title: string;
  context: string;
  seekingRole: string;
  mode: CollaborationMode;
  location: string | null;
  level: CollaborationLevel;
  topic: string | null;
  tags: string[];
}

export async function createCollaboration(
  authorId: string,
  authorSnapshot: CollaborationAuthorSnapshot,
  input: CreateCollaborationInput,
): Promise<string> {
  const collaborationRef = doc(collection(db, COLLECTIONS.collaborations));
  trackFirestoreWrite('firestore.setDoc');
  await setDoc(collaborationRef, {
    title: input.title,
    context: input.context,
    seekingRole: input.seekingRole,
    mode: input.mode,
    location: input.location,
    level: input.level,
    topic: input.topic,
    tags: input.tags,
    authorId,
    authorSnapshot,
    status: 'open',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return collaborationRef.id;
}

export async function updateCollaboration(
  collaborationId: string,
  input: CreateCollaborationInput,
): Promise<void> {
  trackFirestoreWrite('firestore.updateDoc');
  await updateDoc(doc(db, COLLECTIONS.collaborations, collaborationId), {
    title: input.title,
    context: input.context,
    seekingRole: input.seekingRole,
    mode: input.mode,
    location: input.location,
    level: input.level,
    topic: input.topic,
    tags: input.tags,
    updatedAt: serverTimestamp(),
  });
}

export type CollaborationRequestStatus = 'pending' | 'accepted' | 'rejected';

export interface CollaborationRequestRead {
  id: string;
  collaborationId: string;
  collaborationTitle: string;
  fromUid: string;
  toUid: string;
  status: CollaborationRequestStatus;
  message: string | null;
  fromUserName: string | null;
  fromUserPhoto: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export async function sendCollaborationRequest(input: {
  collaborationId: string;
  collaborationTitle: string;
  fromUid: string;
  toUid: string;
  message: string | null;
  fromUserName: string | null;
  fromUserPhoto: string | null;
}): Promise<string> {
  const existingQuery = query(
    collection(db, COLLECTIONS.collaborationRequests),
    where('fromUid', '==', input.fromUid),
    where('collaborationId', '==', input.collaborationId),
  );
  const existing = await getDocs(existingQuery);
  trackFirestoreRead('firestore.getDocs', existing.size);

  if (!existing.empty) {
    const statuses = existing.docs.map((docSnap) => docSnap.data().status);
    if (statuses.includes('pending')) {
      throw new Error('Ya enviaste una solicitud para este proyecto.');
    }
    if (statuses.includes('accepted')) {
      throw new Error('Esta solicitud ya fue aceptada.');
    }
  }

  // A new attempt after rejection gets a new slot. Concurrent sends share the same slot.
  const slot = [input.collaborationId, input.fromUid, String(existing.size)].join('\n');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(slot));
  const id = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
  const requestRef = doc(db, COLLECTIONS.collaborationRequests, id);
  trackFirestoreWrite('firestore.setDoc');
  try {
    await setDoc(requestRef, {
      collaborationId: input.collaborationId,
      collaborationTitle: input.collaborationTitle,
      fromUid: input.fromUid,
      toUid: input.toUid,
      status: 'pending',
      message: input.message,
      fromUserName: input.fromUserName,
      fromUserPhoto: input.fromUserPhoto,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'permission-denied'
    ) {
      const saved = await getDocFromServer(requestRef).catch(() => null);
      const data = saved?.data();
      if (
        data?.fromUid === input.fromUid &&
        data.collaborationId === input.collaborationId &&
        data.status === 'pending'
      )
        return requestRef.id;
    }
    throw error;
  }

  return requestRef.id;
}

export async function deleteCollaboration(
  authorId: string,
  collaborationId: string,
): Promise<void> {
  const pendingQuery = query(
    collection(db, COLLECTIONS.collaborationRequests),
    where('collaborationId', '==', collaborationId),
    where('toUid', '==', authorId),
    where('status', '==', 'pending'),
  );
  const pendingSnapshot = await getDocs(pendingQuery);
  trackFirestoreRead('firestore.getDocs', pendingSnapshot.size);

  const batch = writeBatch(db);
  pendingSnapshot.docs.forEach((docSnap) => {
    batch.update(docSnap.ref, {
      status: 'rejected',
      updatedAt: serverTimestamp(),
    });
  });

  batch.delete(doc(db, COLLECTIONS.collaborations, collaborationId));
  await batch.commit();
}

export async function getSentCollaborationRequestIds(
  uid: string,
  limitCount?: number,
): Promise<string[]> {
  const q = query(
    collection(db, COLLECTIONS.collaborationRequests),
    where('fromUid', '==', uid),
    ...(limitCount ? [limit(limitCount)] : []),
  );
  const snapshot = await getDocs(q);
  trackFirestoreRead('firestore.getDocs', snapshot.size);

  const ids = new Set<string>();
  snapshot.docs.forEach((docSnap) => {
    const data = docSnap.data() as { collaborationId?: unknown; status?: unknown };
    if (
      typeof data.collaborationId === 'string' &&
      data.collaborationId.length > 0 &&
      (data.status === 'pending' || data.status === 'accepted')
    ) {
      ids.add(data.collaborationId);
    }
  });

  return Array.from(ids);
}

export async function getPendingCollaborationRequests(
  uid: string,
  limitCount: number = SMALL_LIST_LIMIT,
): Promise<CollaborationRequestRead[]> {
  const q = query(
    collection(db, COLLECTIONS.collaborationRequests),
    where('toUid', '==', uid),
    where('status', '==', 'pending'),
    orderBy('createdAt', 'desc'),
    limit(limitCount),
  );
  const snapshot = await getDocs(q);
  trackFirestoreRead('firestore.getDocs', snapshot.size);

  const items = snapshot.docs.map((docSnap) => {
    const data = docSnap.data();
    const createdAt = toDate(data.createdAt) || new Date();
    const updatedAt = toDate(data.updatedAt) || createdAt;

    return {
      id: docSnap.id,
      collaborationId: data.collaborationId || '',
      collaborationTitle: data.collaborationTitle || '',
      fromUid: data.fromUid || '',
      toUid: data.toUid || '',
      status: (data.status as CollaborationRequestStatus) || 'pending',
      message: data.message || null,
      fromUserName: data.fromUserName || null,
      fromUserPhoto: data.fromUserPhoto || null,
      createdAt,
      updatedAt,
    } as CollaborationRequestRead;
  });

  return items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function acceptCollaborationRequest(requestId: string): Promise<void> {
  trackFirestoreWrite('firestore.updateDoc');
  await updateDoc(doc(db, COLLECTIONS.collaborationRequests, requestId), {
    status: 'accepted',
    updatedAt: serverTimestamp(),
  });
}

export async function rejectCollaborationRequest(requestId: string): Promise<void> {
  trackFirestoreWrite('firestore.updateDoc');
  await updateDoc(doc(db, COLLECTIONS.collaborationRequests, requestId), {
    status: 'rejected',
    updatedAt: serverTimestamp(),
  });
}
