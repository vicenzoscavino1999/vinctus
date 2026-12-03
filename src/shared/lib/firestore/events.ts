import {
  collection,
  collectionGroup,
  deleteDoc as _deleteDoc,
  doc,
  getCountFromServer as _getCountFromServer,
  getDoc as _getDoc,
  getDocs as _getDocs,
  limit,
  writeBatch,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  where,
  type FieldValue,
} from 'firebase/firestore';
import { trackFirestoreRead, trackFirestoreWrite } from '@/shared/lib/devMetrics';
import { auth, db, functions } from '@/shared/lib/firebase';
import { httpsCallable } from 'firebase/functions';
import { COLLECTIONS, SUBCOLLECTIONS } from '@/shared/lib/firestore/firestoreContract';

const DEFAULT_LIMIT = 30;

type EventVisibility = 'public' | 'private';

interface FirestoreEvent {
  id: string;
  title: string;
  description: string | null;
  startAt: Date | null;
  endAt: Date | null;
  city: string | null;
  venue: string | null;
  capacity: number | null;
  attendeesCount: number | null;
  visibility: EventVisibility;
  createdBy: string;
  coverUrl: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
}

interface CreateEventInput {
  title: string;
  description: string | null;
  startAt: Date;
  endAt?: Date | null;
  city: string | null;
  venue: string | null;
  capacity: number | null;
  visibility: EventVisibility;
  coverUrl?: string | null;
}

interface EventWrite {
  title: string;
  description: string | null;
  startAt: Date;
  endAt: Date | null;
  city: string | null;
  venue: string | null;
  capacity: number | null;
  visibility: EventVisibility;
  createdBy: string;
  coverUrl: string | null;
  createdAt: FieldValue;
  updatedAt: FieldValue;
}

interface EventAttendeeWrite {
  uid: string;
  joinedAt: FieldValue;
}

const toDate = (value: unknown): Date | undefined => {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return undefined;
};

const getDoc = ((...args: unknown[]) => {
  trackFirestoreRead('firestore.getDoc');
  return (_getDoc as (...innerArgs: unknown[]) => unknown)(...args);
}) as typeof _getDoc;

const getDocs = ((...args: unknown[]) => {
  const result = (_getDocs as (...innerArgs: unknown[]) => unknown)(...args);
  if (
    typeof result === 'object' &&
    result !== null &&
    'then' in result &&
    typeof (result as Promise<unknown>).then === 'function'
  ) {
    return (result as Promise<unknown>).then((snapshot) => {
      const size = (snapshot as { size?: unknown }).size;
      const safeSize =
        typeof size === 'number' && Number.isFinite(size) && size >= 0 ? Math.floor(size) : 1;
      trackFirestoreRead('firestore.getDocs', Math.max(1, safeSize));
      return snapshot;
    });
  }

  const size = (result as { size?: unknown }).size;
  const safeSize =
    typeof size === 'number' && Number.isFinite(size) && size >= 0 ? Math.floor(size) : 1;
  trackFirestoreRead('firestore.getDocs', Math.max(1, safeSize));
  return result;
}) as typeof _getDocs;

const getCountFromServer = ((...args: unknown[]) => {
  trackFirestoreRead('firestore.getCountFromServer');
  return (_getCountFromServer as (...innerArgs: unknown[]) => unknown)(...args);
}) as typeof _getCountFromServer;

const deleteDoc = ((...args: unknown[]) => {
  trackFirestoreWrite('firestore.deleteDoc');
  return (_deleteDoc as (...innerArgs: unknown[]) => unknown)(...args);
}) as typeof _deleteDoc;

export async function createEvent(ownerId: string, input: CreateEventInput): Promise<string> {
  const eventRef = doc(collection(db, COLLECTIONS.events));
  const batch = writeBatch(db);
  batch.set(
    eventRef,
    {
      title: input.title,
      description: input.description,
      startAt: input.startAt,
      endAt: input.endAt ?? null,
      city: input.city,
      venue: input.venue,
      capacity: input.capacity,
      visibility: input.visibility,
      createdBy: ownerId,
      coverUrl: input.coverUrl ?? null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    } as EventWrite,
    { merge: false },
  );

  const attendeeRef = doc(eventRef, SUBCOLLECTIONS.attendees, ownerId);
  batch.set(attendeeRef, {
    uid: ownerId,
    joinedAt: serverTimestamp(),
  } satisfies EventAttendeeWrite);
  await batch.commit();
  return eventRef.id;
}

export async function updateEvent(eventId: string, input: CreateEventInput): Promise<void> {
  await httpsCallable(
    functions,
    'editEncounter',
  )({
    ...input,
    eventId,
    startAt: input.startAt.getTime(),
    endAt: input.endAt?.getTime() ?? null,
    coverUrl: input.coverUrl ?? null,
  });
}

export async function getEvent(eventId: string): Promise<FirestoreEvent | null> {
  const snap = await getDoc(doc(db, COLLECTIONS.events, eventId));
  if (!snap.exists()) return null;
  const data = snap.data();
  return {
    id: snap.id,
    title: data.title,
    description: data.description ?? null,
    startAt: toDate(data.startAt) ?? null,
    endAt: toDate(data.endAt) ?? null,
    city: data.city ?? null,
    venue: data.venue ?? null,
    capacity: typeof data.capacity === 'number' ? data.capacity : null,
    attendeesCount: typeof data.attendeesCount === 'number' ? data.attendeesCount : null,
    visibility: (data.visibility as EventVisibility) ?? 'public',
    createdBy: data.createdBy,
    coverUrl: data.coverUrl ?? null,
    createdAt: toDate(data.createdAt) ?? null,
    updatedAt: toDate(data.updatedAt) ?? null,
  };
}

export async function getUpcomingEvents(
  limitCount: number = DEFAULT_LIMIT,
  ownerId?: string,
): Promise<FirestoreEvent[]> {
  const now = Timestamp.now();
  const upcomingQuery = query(
    collection(db, COLLECTIONS.events),
    where('visibility', '==', 'public'),
    where('startAt', '>=', now),
    orderBy('startAt', 'asc'),
    limit(limitCount),
  );
  const upcomingSnap = await getDocs(upcomingQuery);
  const mapSnap = (snap: typeof upcomingSnap) =>
    snap.docs.map((docSnap) => {
      const data = docSnap.data();
      return {
        id: docSnap.id,
        title: data.title,
        description: data.description ?? null,
        startAt: toDate(data.startAt) ?? null,
        endAt: toDate(data.endAt) ?? null,
        city: data.city ?? null,
        venue: data.venue ?? null,
        capacity: typeof data.capacity === 'number' ? data.capacity : null,
        attendeesCount: typeof data.attendeesCount === 'number' ? data.attendeesCount : null,
        visibility: (data.visibility as EventVisibility) ?? 'public',
        createdBy: data.createdBy,
        coverUrl: data.coverUrl ?? null,
        createdAt: toDate(data.createdAt) ?? null,
        updatedAt: toDate(data.updatedAt) ?? null,
      };
    });

  const upcoming = mapSnap(upcomingSnap);
  if (!ownerId) return upcoming;
  const [own, bookings] = await Promise.all([
    getDocs(query(collection(db, COLLECTIONS.events), where('createdBy', '==', ownerId))),
    getDocs(query(collectionGroup(db, SUBCOLLECTIONS.attendees), where('uid', '==', ownerId))),
  ]);
  const events = new Map(upcoming.map((event) => [event.id, event]));
  for (const event of mapSnap(own)) {
    if (event.startAt && (event.endAt ?? event.startAt) >= now.toDate())
      events.set(event.id, event);
  }
  const ids = bookings.docs.flatMap((booking) => {
    const ref = booking.ref.parent.parent;
    return ref?.parent.path === COLLECTIONS.events && !events.has(ref.id) ? [ref.id] : [];
  });
  const reserved = await Promise.all(
    ids.map(async (id) => {
      try {
        return await getEvent(id);
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'permission-denied'
        )
          return null;
        throw error;
      }
    }),
  );
  for (const event of reserved) {
    if (event?.startAt && (event.endAt ?? event.startAt) >= now.toDate())
      events.set(event.id, event);
  }
  return [...events.values()].sort((a, b) => a.startAt!.getTime() - b.startAt!.getTime());
}

export async function joinEvent(eventId: string, uid: string): Promise<void> {
  if (auth.currentUser?.uid !== uid) throw new Error('Vuelve a iniciar sesión.');
  await httpsCallable(functions, 'reserveEventSeat')({ eventId });
}

export async function leaveEvent(eventId: string, uid: string): Promise<void> {
  await deleteDoc(doc(db, COLLECTIONS.events, eventId, SUBCOLLECTIONS.attendees, uid));
}

export async function deleteEvent(eventId: string): Promise<void> {
  await deleteDoc(doc(db, COLLECTIONS.events, eventId));
}

export async function isEventAttendee(eventId: string, uid: string): Promise<boolean> {
  const snap = await getDoc(doc(db, COLLECTIONS.events, eventId, SUBCOLLECTIONS.attendees, uid));
  return snap.exists();
}

export async function getEventAttendeeCount(eventId: string): Promise<number> {
  const snap = await getCountFromServer(
    collection(db, COLLECTIONS.events, eventId, SUBCOLLECTIONS.attendees),
  );
  return snap.data().count;
}
