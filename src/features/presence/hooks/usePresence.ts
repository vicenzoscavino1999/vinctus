import { useEffect, useState } from 'react';
import { describePresence, subscribeToPresence, type PresenceRead } from '@/features/presence/api';

/** Refreshes "Activo hace 5 min" without new reads. */
const TICK_MS = 30_000;

/**
 * "En línea" / "Activo hace X" for someone else, or null when they share neither or can't be
 * read (blocked, or a private account you don't follow).
 */
export function usePresence(uid: string | null | undefined) {
  const [presence, setPresence] = useState<{ uid: string; value: PresenceRead | null } | null>(
    null,
  );
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!uid) return;
    return subscribeToPresence(uid, (value) => setPresence({ uid, value }));
  }, [uid]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  const current = uid && presence?.uid === uid ? presence.value : null;
  return describePresence(current, now);
}
