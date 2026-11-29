import { useEffect } from 'react';
import {
  getUserSettings,
  PRESENCE_CHOICES_EVENT,
  PRESENCE_HEARTBEAT_MS,
  writePresence,
  type PresenceChoices,
} from '@/features/presence/api';

/**
 * While the app is open and visible, tells others the signed-in user is active (every two
 * minutes), following their own "Mostrar en línea" and "Mostrar última vez activo". When the tab
 * is hidden and they only share "en línea", it leaves no time behind. Best effort: a failed write
 * is simply tried again on the next beat.
 */
export function usePresenceHeartbeat(uid: string | null): void {
  useEffect(() => {
    if (!uid || typeof window === 'undefined' || typeof document === 'undefined') return;
    let cancelled = false;
    let choices: PresenceChoices | null = null;
    const isVisible = () => document.visibilityState === 'visible';

    const beat = (active: boolean) => {
      if (!choices) return;
      void writePresence(uid, choices, active).catch(() => undefined);
    };

    const loadChoices = async (beatAfter: boolean) => {
      try {
        const { privacy } = await getUserSettings(uid);
        if (cancelled) return;
        choices = { showOnline: privacy.showOnlineStatus, showLastActive: privacy.showLastActive };
        if (beatAfter && isVisible()) beat(true);
      } catch {
        // Presence is a nicety; the next beat tries again.
      }
    };

    const onVisibility = () => {
      if (isVisible()) beat(true);
      else if (choices && !choices.showLastActive) beat(false);
    };
    // Saving the settings already wrote presence; only the choices need refreshing.
    const onChoicesChanged = () => void loadChoices(false);

    void loadChoices(true);
    const timer = window.setInterval(() => {
      if (isVisible()) beat(true);
    }, PRESENCE_HEARTBEAT_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(PRESENCE_CHOICES_EVENT, onChoicesChanged);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(PRESENCE_CHOICES_EVENT, onChoicesChanged);
    };
  }, [uid]);
}
