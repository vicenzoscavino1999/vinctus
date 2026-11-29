import { useCallback, useEffect, useRef, useState } from 'react';
import { AtSign, Loader2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/auth';
import { useToast } from '@/shared/ui/Toast';
import { notifyNotificationsUpdated } from '@/features/notifications/api';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  getUserSettings,
  updateNotificationSettings,
  type NotificationSettings,
} from '@/features/settings/api';
import {
  SettingsGroup,
  SettingsHeader,
  SettingsSwitch,
} from '@/features/settings/components/SettingsList';

/**
 * Only the choices that do something today. Push alerts come with the phone notifications
 * work; the e-mail ones (emailEnabled, weeklyDigest, productUpdates) stay stored but hidden
 * until Vinctus sends e-mail.
 */
const SettingsNotificationsPage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();
  const [settings, setSettings] = useState<NotificationSettings>(DEFAULT_NOTIFICATION_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const loadSeqRef = useRef(0);

  const loadSettings = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (!user?.uid) {
      setSettings(DEFAULT_NOTIFICATION_SETTINGS);
      setLoadError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getUserSettings(user.uid);
      if (seq !== loadSeqRef.current) return;
      setSettings(data.notifications);
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      console.error('Error loading notification settings:', error);
      setLoadError('No se pudieron cargar tus preferencias de notificaciones.');
      showToast('No se pudieron cargar las preferencias.', 'error');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [user?.uid, showToast]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleUpdate = async (next: NotificationSettings) => {
    if (!user || saving || loading || loadError) return;
    const previous = settings;
    setSettings(next);
    setSaving(true);
    try {
      await updateNotificationSettings(user.uid, next);
      // The bell's count follows "Solo menciones".
      notifyNotificationsUpdated();
    } catch (error) {
      console.error('Error saving notification settings:', error);
      setSettings(previous);
      showToast('No se pudieron guardar los cambios.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const disabled = loading || saving || !user || !!loadError;

  return (
    <div className="fade-in mx-auto max-w-2xl pb-24">
      <SettingsHeader
        title="Notificaciones"
        subtitle="Qué avisos ves en la campana"
        onBack={() => navigate(-1)}
      />

      {!user ? (
        <div className="py-10 text-center text-sm text-neutral-500">
          Inicia sesión para configurar notificaciones.
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-neutral-500">
          <Loader2 size={16} className="animate-spin" />
          Cargando preferencias...
        </div>
      ) : loadError ? (
        <div className="space-y-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-5">
          <p className="text-sm text-red-200">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadSettings()}
            className="rounded-lg border border-red-400/40 px-4 py-2 text-xs font-medium text-red-100 transition-colors hover:bg-red-500/20"
          >
            Reintentar
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          <SettingsGroup
            title="Actividad"
            footer="Las solicitudes de seguimiento y de grupos siempre te llegan."
          >
            <SettingsSwitch
              icon={AtSign}
              label="Solo menciones"
              detail="Te avisamos solo cuando alguien te menciona con @"
              checked={settings.mentionsOnly}
              onChange={() => handleUpdate({ ...settings, mentionsOnly: !settings.mentionsOnly })}
              disabled={disabled}
            />
          </SettingsGroup>
        </div>
      )}
    </div>
  );
};

export default SettingsNotificationsPage;
