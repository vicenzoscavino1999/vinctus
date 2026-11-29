import { describe, expect, it } from 'vitest';
import {
  isAppleMobile,
  isAppPath,
  isUsableToken,
  parseDeviceRecord,
  pushAvailability,
  type PushEnvironment,
} from './pushSupport';

const chrome =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const iphone =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const ipadAsMac =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';

const env = (overrides: Partial<PushEnvironment> = {}): PushEnvironment => ({
  configured: true,
  userAgent: chrome,
  maxTouchPoints: 0,
  standalone: false,
  supported: true,
  permission: 'default',
  ...overrides,
});

describe('pushAvailability', () => {
  it('stays hidden with no web push key', () => {
    expect(pushAvailability(env({ configured: false }))).toBe('not-configured');
  });

  it('asks iPhone and iPad users to add Vinctus to the home screen first', () => {
    expect(pushAvailability(env({ userAgent: iphone, supported: false, permission: null }))).toBe(
      'needs-install',
    );
    expect(pushAvailability(env({ userAgent: ipadAsMac, maxTouchPoints: 5 }))).toBe(
      'needs-install',
    );
    expect(pushAvailability(env({ userAgent: iphone, standalone: true }))).toBe('ready');
    // A real Mac has no touch screen.
    expect(pushAvailability(env({ userAgent: ipadAsMac }))).toBe('ready');
  });

  it('tells apart unsupported browsers and blocked permission', () => {
    expect(pushAvailability(env({ supported: false }))).toBe('unsupported');
    expect(pushAvailability(env({ permission: null }))).toBe('unsupported');
    expect(pushAvailability(env({ permission: 'denied' }))).toBe('denied');
    expect(pushAvailability(env({ permission: 'granted' }))).toBe('ready');
  });

  it('recognizes Apple phones and tablets', () => {
    expect(isAppleMobile(iphone, 5)).toBe(true);
    expect(isAppleMobile(chrome, 10)).toBe(false);
  });
});

describe('device record', () => {
  it('reads only complete records', () => {
    expect(parseDeviceRecord(JSON.stringify({ uid: 'u', token: 't', savedAt: 1 }))).toEqual({
      uid: 'u',
      token: 't',
      savedAt: 1,
    });
    expect(parseDeviceRecord(JSON.stringify({ uid: 'u' }))).toBeNull();
    expect(parseDeviceRecord('not json')).toBeNull();
    expect(parseDeviceRecord(null)).toBeNull();
  });

  it('opens only pages of the app from an alert', () => {
    expect(isAppPath('/post/p1')).toBe(true);
    expect(isAppPath('//evil.example')).toBe(false);
    expect(isAppPath('https://evil.example')).toBe(false);
    expect(isAppPath(undefined)).toBe(false);
  });

  it('accepts tokens that can be a document id', () => {
    expect(isUsableToken('abc:DEF-123_x')).toBe(true);
    expect(isUsableToken('a/b')).toBe(false);
    expect(isUsableToken('')).toBe(false);
  });
});
