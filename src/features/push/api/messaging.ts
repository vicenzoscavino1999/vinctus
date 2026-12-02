import app from '@/shared/lib/firebase';
import { deletePushToken, savePushToken } from '@/shared/lib/firestore';
import {
  isUsableToken,
  parseDeviceRecord,
  PUSH_DEVICE_KEY,
  PUSH_REFRESH_MS,
  type PushDeviceRecord,
  type PushEnvironment,
} from '@/features/push/model/pushSupport';

/**
 * Push alerts on this browser with Firebase Cloud Messaging. The worker that shows them is
 * public/push-sw.js, registered apart from the app's offline worker (sw.js) so the two never
 * get in each other's way. The server side is functions/src/push.ts.
 */

/**
 * Public web push keys by Firebase project (Firebase console > Project settings > Cloud
 * Messaging > Web Push certificates). They are public by design: every browser gets them.
 * VITE_FIREBASE_VAPID_KEY wins when set. With no key the option stays hidden.
 */
const WEB_PUSH_KEYS: Record<string, string> = {
  'vinctus-daf32':
    'BIwGm10pR7LM7kgw0-dkNHam1mZHZ2v1okzdHltg48xB2YaRf6RSH930A0Ht-h0Ds85e-nP-qvU4DzDrZsltE74',
};

export function webPushKey(): string | null {
  const fromEnv = import.meta.env.VITE_FIREBASE_VAPID_KEY?.trim();
  if (fromEnv) return fromEnv;
  return WEB_PUSH_KEYS[import.meta.env.VITE_FIREBASE_PROJECT_ID] ?? null;
}

export const PUSH_WORKER_URL = '/push-sw.js';
export const PUSH_WORKER_SCOPE = '/push/';
/** Posted by the worker to an open, focused Vinctus instead of showing an alert. */
export const PUSH_MESSAGE_TYPE = 'vinctus:push';
/** Posted by the worker when an alert is tapped and Vinctus is already open. */
export const PUSH_OPEN_TYPE = 'vinctus:open';

export class PushPermissionError extends Error {
  constructor(readonly permission: NotificationPermission) {
    super(`Notification permission: ${permission}`);
    this.name = 'PushPermissionError';
  }
}

export function readDeviceRecord(): PushDeviceRecord | null {
  try {
    return parseDeviceRecord(window.localStorage.getItem(PUSH_DEVICE_KEY));
  } catch {
    return null;
  }
}

function writeDeviceRecord(record: PushDeviceRecord): void {
  try {
    window.localStorage.setItem(PUSH_DEVICE_KEY, JSON.stringify(record));
  } catch {
    // Blocked storage: the token stays saved on the server and is refreshed next time.
  }
}

function clearDeviceRecord(): void {
  try {
    window.localStorage.removeItem(PUSH_DEVICE_KEY);
  } catch {
    // Nothing stored.
  }
}

const notificationPermission = (): NotificationPermission | null =>
  typeof Notification === 'undefined' ? null : Notification.permission;

/** What this browser offers; loads the Messaging SDK only when a key is configured. */
export async function readPushEnvironment(): Promise<PushEnvironment> {
  const nav: (Navigator & { standalone?: boolean }) | undefined =
    typeof navigator === 'undefined' ? undefined : navigator;
  const configured = webPushKey() !== null;
  const basic =
    !!nav &&
    'serviceWorker' in nav &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'Notification' in window;
  let supported = false;
  if (configured && basic) {
    try {
      supported = await (await import('firebase/messaging')).isSupported();
    } catch {
      supported = false;
    }
  }
  const standalone =
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches) ||
    nav?.standalone === true;
  return {
    configured,
    userAgent: nav?.userAgent ?? '',
    maxTouchPoints: nav?.maxTouchPoints ?? 0,
    standalone,
    supported,
    permission: notificationPermission(),
  };
}

/** Whether this browser gets alerts for `uid` right now. */
export function pushEnabledOnThisDevice(uid: string): boolean {
  const record = readDeviceRecord();
  return !!record && record.uid === uid && notificationPermission() === 'granted';
}

const ACTIVATION_TIMEOUT_MS = 10_000;

async function pushWorker(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register(PUSH_WORKER_URL, {
    scope: PUSH_WORKER_SCOPE,
  });
  const worker = registration.installing ?? registration.waiting;
  if (registration.active || !worker) return registration;
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, ACTIVATION_TIMEOUT_MS);
    const onChange = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return;
      window.clearTimeout(timer);
      worker.removeEventListener('statechange', onChange);
      resolve();
    };
    worker.addEventListener('statechange', onChange);
  });
  return registration;
}

async function currentToken(): Promise<string> {
  const vapidKey = webPushKey();
  if (!vapidKey) throw new Error('Web push is not configured for this project');
  const serviceWorkerRegistration = await pushWorker();
  const { getMessaging, getToken } = await import('firebase/messaging');
  const token = await getToken(getMessaging(app), { vapidKey, serviceWorkerRegistration });
  if (!isUsableToken(token)) throw new Error('Unusable push token');
  return token;
}

/** Ends this browser's subscription, so its old token stops working at FCM too. */
async function unsubscribeBrowser(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration(PUSH_WORKER_SCOPE);
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription && !(await subscription.unsubscribe())) {
    throw new Error('El navegador no confirmó la baja de los avisos.');
  }
}

/** From a tap: asks the browser's permission, then saves this browser for `uid`. */
export async function enablePushOnThisDevice(uid: string): Promise<void> {
  const permission =
    notificationPermission() === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') throw new PushPermissionError(permission);
  const token = await currentToken();
  await savePushToken(uid, token, 'web');
  const previous = readDeviceRecord();
  if (previous && previous.uid === uid && previous.token !== token) {
    await deletePushToken(previous.token).catch(() => undefined);
  }
  writeDeviceRecord({ uid, token, savedAt: Date.now() });
}

/** Stops alerts on this browser: from Ajustes, and before signing out. */
export async function disablePushOnThisDevice(): Promise<void> {
  const record = readDeviceRecord();
  if (!record) return;
  const results = await Promise.allSettled([deletePushToken(record.token), unsubscribeBrowser()]);
  if (results.every((result) => result.status === 'rejected')) {
    throw new Error('No se pudieron desactivar los avisos. Intenta de nuevo.');
  }
  if (readDeviceRecord()?.token === record.token) clearDeviceRecord();
}

/**
 * When the app opens: refreshes this browser's token about once a day, and lets it go when it
 * belongs to someone else (a change of account without signing out) or alerts were blocked.
 */
export async function refreshPushOnThisDevice(uid: string, now = Date.now()): Promise<void> {
  const record = readDeviceRecord();
  if (!record || !webPushKey() || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;
  if (record.uid !== uid) {
    await unsubscribeBrowser();
    if (readDeviceRecord()?.token === record.token) clearDeviceRecord();
    return;
  }
  if (notificationPermission() !== 'granted') {
    await disablePushOnThisDevice();
    return;
  }
  if (now - record.savedAt < PUSH_REFRESH_MS) return;
  const token = await currentToken();
  await savePushToken(uid, token, 'web');
  if (token !== record.token) await deletePushToken(record.token).catch(() => undefined);
  writeDeviceRecord({ uid, token, savedAt: now });
}
