import { describe, expect, it } from 'vitest';
import { describePresence, ONLINE_WINDOW_MS } from '@/shared/lib/firestore/presence';

const now = Date.parse('2026-11-28T12:00:00Z');
const ago = (ms: number) => new Date(now - ms);

describe('describePresence', () => {
  it('shows "En línea" only to people who share it, within the online window', () => {
    expect(
      describePresence({ lastActiveAt: ago(60_000), showOnline: true, showLastActive: true }, now),
    ).toEqual({ label: 'En línea', online: true });
    expect(
      describePresence(
        { lastActiveAt: ago(ONLINE_WINDOW_MS + 1), showOnline: true, showLastActive: false },
        now,
      ),
    ).toBeNull();
  });

  it('shows the last activity when shared, even while hiding "en línea"', () => {
    expect(
      describePresence({ lastActiveAt: ago(60_000), showOnline: false, showLastActive: true }, now),
    ).toEqual({ label: 'Activo hace 1 min', online: false });
    expect(
      describePresence(
        { lastActiveAt: ago(3 * 3_600_000), showOnline: true, showLastActive: true },
        now,
      )?.label,
    ).toBe('Activo hace 3 h');
    expect(
      describePresence(
        { lastActiveAt: ago(26 * 3_600_000), showOnline: true, showLastActive: true },
        now,
      )?.label,
    ).toBe('Activo ayer');
  });

  it('shows nothing when they share neither or have no time', () => {
    expect(
      describePresence({ lastActiveAt: ago(1000), showOnline: false, showLastActive: false }, now),
    ).toBeNull();
    expect(
      describePresence({ lastActiveAt: null, showOnline: true, showLastActive: true }, now),
    ).toBeNull();
    expect(describePresence(null, now)).toBeNull();
  });
});
