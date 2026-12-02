import { useState } from 'react';
import { getBlockedUsers } from '@/features/groups/api';

/** The signed-in person's blocked accounts, asked once and shared by activity and requests. */
export type BlockedUsers = {
  get: () => Promise<Set<string>>;
  /** Asks again, for "Actualizar". */
  refresh: () => Promise<Set<string>>;
};

export function useBlockedUsers(uid: string): BlockedUsers {
  const [blocked] = useState<BlockedUsers>(() => {
    let pending: Promise<Set<string>> | null = null;
    let cached: Set<string> | null = null;
    const refresh = () =>
      (pending ??= getBlockedUsers(uid)
        .then((ids) => (cached = new Set(ids)))
        .catch((error: unknown) => {
          cached = null;
          throw error;
        })
        .finally(() => {
          pending = null;
        }));
    return { get: () => pending ?? (cached ? Promise.resolve(cached) : refresh()), refresh };
  });
  return blocked;
}
