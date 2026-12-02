import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PUSH_DEVICE_KEY } from '@/features/push/model/pushSupport';

const firestoreMock = vi.hoisted(() => ({
  savePushToken: vi.fn(async () => undefined),
  deletePushToken: vi.fn(async () => undefined),
}));
const messagingMock = vi.hoisted(() => ({
  getMessaging: vi.fn(() => ({})),
  getToken: vi.fn(async () => 'tok-1'),
  isSupported: vi.fn(async () => true),
}));
vi.mock('@/shared/lib/firebase', () => ({ default: {} }));
vi.mock('@/shared/lib/firestore', () => firestoreMock);
vi.mock('firebase/messaging', () => messagingMock);

const {
  disablePushOnThisDevice,
  enablePushOnThisDevice,
  pushEnabledOnThisDevice,
  PushPermissionError,
  refreshPushOnThisDevice,
} = await import('./messaging');

const unsubscribe = vi.fn(async () => true);
const registration = {
  active: {},
  pushManager: { getSubscription: vi.fn(async () => ({ unsubscribe })) },
};
const register = vi.fn(async () => registration);
let permission: NotificationPermission = 'default';
const requestPermission = vi.fn(async () => permission);

beforeEach(() => {
  vi.stubEnv('VITE_FIREBASE_VAPID_KEY', 'public-key');
  permission = 'default';
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { register, getRegistration: vi.fn(async () => registration) },
  });
  const FakeNotification = Object.defineProperties(function Notification() {}, {
    permission: { get: () => permission },
    requestPermission: {
      value: async () => {
        permission = await requestPermission();
        return permission;
      },
    },
  });
  vi.stubGlobal('Notification', FakeNotification);
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const record = () => JSON.parse(window.localStorage.getItem(PUSH_DEVICE_KEY) ?? 'null');

describe('push on this browser', () => {
  it('asks permission, saves the token for the person and remembers it', async () => {
    requestPermission.mockResolvedValueOnce('granted');

    await enablePushOnThisDevice('ana');

    expect(register).toHaveBeenCalledWith('/push-sw.js', { scope: '/push/' });
    expect(messagingMock.getToken).toHaveBeenCalledWith(
      {},
      { vapidKey: 'public-key', serviceWorkerRegistration: registration },
    );
    expect(firestoreMock.savePushToken).toHaveBeenCalledWith('ana', 'tok-1', 'web');
    expect(record()).toMatchObject({ uid: 'ana', token: 'tok-1' });
    expect(pushEnabledOnThisDevice('ana')).toBe(true);
    expect(pushEnabledOnThisDevice('beto')).toBe(false);
  });

  it('saves nothing when the browser says no', async () => {
    requestPermission.mockResolvedValueOnce('denied');

    await expect(enablePushOnThisDevice('ana')).rejects.toBeInstanceOf(PushPermissionError);
    expect(messagingMock.getToken).not.toHaveBeenCalled();
    expect(firestoreMock.savePushToken).not.toHaveBeenCalled();
    expect(record()).toBeNull();
  });

  it('retains the enabled device if both ways to disable it fail, so the person can retry', async () => {
    permission = 'granted';
    await enablePushOnThisDevice('ana');
    firestoreMock.deletePushToken.mockRejectedValueOnce(new Error('offline'));
    unsubscribe.mockResolvedValueOnce(false);
    await expect(disablePushOnThisDevice()).rejects.toThrow('No se pudieron desactivar');
    expect(pushEnabledOnThisDevice('ana')).toBe(true);
    await disablePushOnThisDevice();
    expect(pushEnabledOnThisDevice('ana')).toBe(false);
  });

  it('turning it off deletes the token and ends the subscription', async () => {
    permission = 'granted';
    await enablePushOnThisDevice('ana');

    await disablePushOnThisDevice();

    expect(firestoreMock.deletePushToken).toHaveBeenCalledWith('tok-1');
    expect(unsubscribe).toHaveBeenCalled();
    expect(record()).toBeNull();
  });

  it('refreshes about once a day and lets go of another person’s device', async () => {
    permission = 'granted';
    const day = 24 * 60 * 60 * 1000;
    window.localStorage.setItem(
      PUSH_DEVICE_KEY,
      JSON.stringify({ uid: 'ana', token: 'tok-1', savedAt: 1_000 }),
    );

    await refreshPushOnThisDevice('ana', 1_000 + day / 2);
    expect(messagingMock.getToken).not.toHaveBeenCalled();

    messagingMock.getToken.mockResolvedValueOnce('tok-2');
    await refreshPushOnThisDevice('ana', 1_000 + day);
    expect(firestoreMock.savePushToken).toHaveBeenCalledWith('ana', 'tok-2', 'web');
    expect(firestoreMock.deletePushToken).toHaveBeenCalledWith('tok-1');
    expect(record()).toMatchObject({ uid: 'ana', token: 'tok-2' });

    // Beto signed in on Ana's browser without her signing out: it stops getting her alerts.
    await refreshPushOnThisDevice('beto');
    expect(unsubscribe).toHaveBeenCalled();
    expect(record()).toBeNull();
  });

  it('forgets the device when alerts were blocked in the browser', async () => {
    permission = 'denied';
    window.localStorage.setItem(
      PUSH_DEVICE_KEY,
      JSON.stringify({ uid: 'ana', token: 'tok-1', savedAt: 1_000 }),
    );

    await refreshPushOnThisDevice('ana');

    expect(firestoreMock.deletePushToken).toHaveBeenCalledWith('tok-1');
    expect(record()).toBeNull();
  });
});
