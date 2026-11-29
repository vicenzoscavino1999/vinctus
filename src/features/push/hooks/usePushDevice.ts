import { useCallback, useEffect, useState } from 'react';
import {
  disablePushOnThisDevice,
  enablePushOnThisDevice,
  pushEnabledOnThisDevice,
  PushPermissionError,
  readPushEnvironment,
} from '@/features/push/api';
import { pushAvailability, type PushAvailability } from '@/features/push/model/pushSupport';

export type PushToggleResult = 'on' | 'off' | 'denied' | 'failed';

/** The "Avisos push" switch in Ajustes > Notificaciones, for this browser. */
export function usePushDevice(uid: string | null) {
  const [availability, setAvailability] = useState<PushAvailability | 'checking'>('checking');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void readPushEnvironment()
      .then((env) => {
        if (cancelled) return;
        setAvailability(pushAvailability(env));
        setEnabled(!!uid && pushEnabledOnThisDevice(uid));
      })
      .catch(() => {
        if (!cancelled) setAvailability('unsupported');
      });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const toggle = useCallback(async (): Promise<PushToggleResult> => {
    if (!uid || busy) return 'failed';
    setBusy(true);
    try {
      if (enabled) {
        await disablePushOnThisDevice();
        setEnabled(false);
        return 'off';
      }
      await enablePushOnThisDevice(uid);
      setEnabled(true);
      return 'on';
    } catch (error) {
      if (error instanceof PushPermissionError) {
        if (error.permission === 'denied') setAvailability('denied');
        return 'denied';
      }
      console.error('Error changing push alerts:', error);
      return 'failed';
    } finally {
      setBusy(false);
    }
  }, [uid, busy, enabled]);

  return { availability, enabled, busy, toggle };
}
