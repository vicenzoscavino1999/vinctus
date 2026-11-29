import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import SettingsNotificationsPage from './SettingsNotificationsPage';

const mockShowToast = vi.fn();
const mockGetUserSettings = vi.fn();
const mockUpdateNotificationSettings = vi.fn();
const mockToggle = vi.fn();
const pushState = vi.hoisted(() => ({
  availability: 'ready' as string,
  enabled: false,
}));

vi.mock('@/context/auth', () => ({
  useAuth: () => ({ user: { uid: 'user_a' } }),
}));

vi.mock('@/shared/ui/Toast', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));

vi.mock('@/features/notifications/api', () => ({
  notifyNotificationsUpdated: vi.fn(),
}));

vi.mock('@/features/push/hooks/usePushDevice', () => ({
  usePushDevice: () => ({ ...pushState, busy: false, toggle: mockToggle }),
}));

const notifications = {
  pushEnabled: false,
  emailEnabled: false,
  mentionsOnly: false,
  weeklyDigest: false,
  productUpdates: false,
};

vi.mock('@/features/settings/api', () => ({
  DEFAULT_NOTIFICATION_SETTINGS: {
    pushEnabled: true,
    emailEnabled: false,
    mentionsOnly: false,
    weeklyDigest: false,
    productUpdates: false,
  },
  getUserSettings: (...args: unknown[]) => mockGetUserSettings(...args),
  updateNotificationSettings: (...args: unknown[]) => mockUpdateNotificationSettings(...args),
}));

const renderPage = () =>
  render(
    <MemoryRouter>
      <SettingsNotificationsPage />
    </MemoryRouter>,
  );

describe('SettingsNotificationsPage push alerts', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    pushState.availability = 'ready';
    pushState.enabled = false;
    mockGetUserSettings.mockResolvedValue({ notifications, privacy: {} });
    mockUpdateNotificationSettings.mockResolvedValue(undefined);
  });

  it('turns alerts on for this browser and push on for the account', async () => {
    mockToggle.mockResolvedValue('on');
    renderPage();

    const pushSwitch = await screen.findByRole('switch', { name: /Avisos push/ });
    expect(pushSwitch).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(pushSwitch);

    await waitFor(() =>
      expect(mockUpdateNotificationSettings).toHaveBeenCalledWith('user_a', {
        ...notifications,
        pushEnabled: true,
      }),
    );
    expect(mockShowToast).toHaveBeenCalledWith('Avisos activados en este navegador.', 'success');
  });

  it('explains how to get alerts on iPhone and keeps the switch off', async () => {
    pushState.availability = 'needs-install';
    renderPage();

    const pushSwitch = await screen.findByRole('switch', { name: /Avisos push/ });
    expect(pushSwitch).toBeDisabled();
    expect(screen.getByText(/Agregar a inicio/)).toBeInTheDocument();
  });

  it('hides the option while web push has no key', async () => {
    pushState.availability = 'not-configured';
    renderPage();

    await screen.findByRole('switch', { name: /Solo menciones/ });
    expect(screen.queryByRole('switch', { name: /Avisos push/ })).toBeNull();
  });
});
