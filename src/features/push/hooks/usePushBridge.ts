import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { notifyNotificationsUpdated } from '@/features/notifications/api';
import { PUSH_MESSAGE_TYPE, PUSH_OPEN_TYPE, refreshPushOnThisDevice } from '@/features/push/api';
import { isAppPath } from '@/features/push/model/pushSupport';

/**
 * Keeps this browser's push token fresh while signed in, and listens to the push worker
 * (public/push-sw.js): an alert that arrives while Vinctus is in front refreshes the bell
 * instead of popping up, and tapping an alert with Vinctus open goes to its page.
 */
export function usePushBridge(uid: string | null): void {
  const navigate = useNavigate();

  useEffect(() => {
    if (!uid) return;
    void refreshPushOnThisDevice(uid).catch(() => undefined);
  }, [uid]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const container = navigator.serviceWorker;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; link?: unknown } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === PUSH_MESSAGE_TYPE) notifyNotificationsUpdated();
      if (data.type === PUSH_OPEN_TYPE && isAppPath(data.link)) navigate(data.link);
    };
    container.addEventListener('message', onMessage);
    container.startMessages?.();
    return () => container.removeEventListener('message', onMessage);
  }, [navigate]);
}
