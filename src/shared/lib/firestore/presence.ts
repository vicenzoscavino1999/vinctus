import {
  doc,
  onSnapshot as _onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  trackFirestoreListener,
  trackFirestoreRead,
  trackFirestoreWrite,
} from '@/shared/lib/devMetrics';
import { db } from '@/shared/lib/firebase';
import { COLLECTIONS } from '@/shared/lib/firestore/firestoreContract';

/**
 * "Mostrar en línea" and "Mostrar última vez activo" (presence/{uid}). The owner rewrites the
 * whole document; with both choices off it holds no time at all. Hiding yours doesn't hide
 * anyone else's.
 */
export interface PresenceChoices {
  showOnline: boolean;
  showLastActive: boolean;
}

export interface PresenceRead extends PresenceChoices {
  lastActiveAt: Date | null;
}

/** Someone counts as online for this long after their last heartbeat. */
export const ONLINE_WINDOW_MS = 3 * 60 * 1000;
/** How often an open, visible app says it's still there. */
export const PRESENCE_HEARTBEAT_MS = 2 * 60 * 1000;

/** Fired after saving privacy choices so the heartbeat picks up the new ones. */
export const PRESENCE_CHOICES_EVENT = 'vinctus:presence-choices';

/**
 * Saves that the signed-in user is active now (`active`), or leaves no time when they aren't, or
 * when they share neither choice.
 */
export async function writePresence(
  uid: string,
  choices: PresenceChoices,
  active: boolean,
): Promise<void> {
  const shares = choices.showOnline || choices.showLastActive;
  trackFirestoreWrite('firestore.setDoc');
  await setDoc(doc(db, COLLECTIONS.presence, uid), {
    lastActiveAt: active && shares ? serverTimestamp() : null,
    showOnline: choices.showOnline,
    showLastActive: choices.showLastActive,
    updatedAt: serverTimestamp(),
  });
}

const toPresence = (data: Record<string, unknown> | undefined): PresenceRead | null => {
  if (!data) return null;
  const raw = data.lastActiveAt;
  const lastActiveAt = raw instanceof Timestamp ? raw.toDate() : raw instanceof Date ? raw : null;
  return {
    lastActiveAt,
    showOnline: data.showOnline === true,
    showLastActive: data.showLastActive === true,
  };
};

/** Someone else's presence; `null` when they have none or it can't be read. */
export function subscribeToPresence(
  uid: string,
  onData: (presence: PresenceRead | null) => void,
): Unsubscribe {
  const unsubscribe = _onSnapshot(
    doc(db, COLLECTIONS.presence, uid),
    (snapshot) => {
      trackFirestoreRead('firestore.onSnapshot');
      onData(snapshot.exists() ? toPresence(snapshot.data()) : null);
    },
    () => onData(null),
  );
  return trackFirestoreListener('presence.onSnapshot', unsubscribe);
}

const relativeAgo = (ms: number, date: Date): string => {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'hace un momento';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'ayer';
  if (days < 7) return `hace ${days} días`;
  return `el ${date.toLocaleDateString('es', { day: 'numeric', month: 'short' })}`;
};

/**
 * What to show under a name: "En línea", "Activo hace 5 min", or nothing, following the
 * person's own choices.
 */
export function describePresence(
  presence: PresenceRead | null,
  now: number = Date.now(),
): { label: string; online: boolean } | null {
  if (!presence?.lastActiveAt) return null;
  const age = Math.max(0, now - presence.lastActiveAt.getTime());
  if (presence.showOnline && age < ONLINE_WINDOW_MS) return { label: 'En línea', online: true };
  if (presence.showLastActive) {
    return { label: `Activo ${relativeAgo(age, presence.lastActiveAt)}`, online: false };
  }
  return null;
}
