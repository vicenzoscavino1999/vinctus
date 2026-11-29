/**
 * Whether this browser can get push alerts, and why not. Kept apart from the browser APIs so it
 * can be tested: the hook passes what it sees.
 */
export type PushAvailability =
  /** No web push key for this Firebase project yet: the option stays hidden. */
  | 'not-configured'
  /** iPhone or iPad: only Vinctus added to the home screen gets alerts. */
  | 'needs-install'
  | 'unsupported'
  /** The person blocked alerts for this site in the browser. */
  | 'denied'
  | 'ready';

export interface PushEnvironment {
  configured: boolean;
  userAgent: string;
  maxTouchPoints: number;
  /** Opened from the home screen (display-mode: standalone). */
  standalone: boolean;
  /** Service workers, PushManager and Notification exist (and Firebase says it works). */
  supported: boolean;
  permission: NotificationPermission | null;
}

/** iPhone, iPad, or an iPad that says it's a Mac. */
export function isAppleMobile(userAgent: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

export function pushAvailability(env: PushEnvironment): PushAvailability {
  if (!env.configured) return 'not-configured';
  if (isAppleMobile(env.userAgent, env.maxTouchPoints) && !env.standalone) return 'needs-install';
  if (!env.supported || env.permission === null) return 'unsupported';
  if (env.permission === 'denied') return 'denied';
  return 'ready';
}

/** The device saved on this browser, and for whom (localStorage). */
export interface PushDeviceRecord {
  uid: string;
  token: string;
  /** When the token was last saved, to refresh it about once a day. */
  savedAt: number;
}

export const PUSH_DEVICE_KEY = 'vinctus-push-device';
export const PUSH_REFRESH_MS = 24 * 60 * 60 * 1000;

export function parseDeviceRecord(raw: string | null): PushDeviceRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PushDeviceRecord>;
    return typeof value.uid === 'string' &&
      typeof value.token === 'string' &&
      typeof value.savedAt === 'number'
      ? { uid: value.uid, token: value.token, savedAt: value.savedAt }
      : null;
  } catch {
    return null;
  }
}

/** Only paths inside the app ("/post/abc"), never another site ("//x" or "https://"). */
export const isAppPath = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('/') && !value.startsWith('//');

/** A Firestore document id can't hold "/", and FCM tokens never do. */
export const isUsableToken = (token: string) =>
  token.length > 0 && token.length <= 1000 && !token.includes('/');
