import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Ban,
  Circle,
  Clock,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Search,
  Shield,
  User as UserIcon,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { useAuth } from '@/context/auth';
import { useToast } from '@/shared/ui/Toast';
import { functions } from '@/shared/lib/firebase';
import {
  SettingsGroup,
  SettingsHeader,
  SettingsRow,
  SettingsSwitch,
} from '@/features/settings/components/SettingsList';
import {
  DEFAULT_PRIVACY_SETTINGS,
  getBlockedUsersProfiles,
  getUserSettings,
  unblockBlockedUser,
  updatePrivacySettings,
  type BlockedUserSummary,
  type PrivacySettings,
} from '@/features/settings/api';

const SettingsPrivacySecurityPage = () => {
  const navigate = useNavigate();
  const { user, resetPassword } = useAuth();
  const { showToast } = useToast();
  const [settings, setSettings] = useState<PrivacySettings>(DEFAULT_PRIVACY_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [blockedUsers, setBlockedUsers] = useState<BlockedUserSummary[]>([]);
  const [loadingBlocked, setLoadingBlocked] = useState(true);
  const [blockedError, setBlockedError] = useState<string | null>(null);
  const [pendingUnblockUid, setPendingUnblockUid] = useState<string | null>(null);

  const settingsSeqRef = useRef(0);
  const blockedSeqRef = useRef(0);

  const loadSettings = useCallback(async () => {
    const seq = ++settingsSeqRef.current;
    if (!user?.uid) {
      setSettings(DEFAULT_PRIVACY_SETTINGS);
      setLoadError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getUserSettings(user.uid);
      if (seq !== settingsSeqRef.current) return;
      setSettings(data.privacy);
    } catch (error) {
      if (seq !== settingsSeqRef.current) return;
      console.error('Error loading privacy settings:', error);
      setLoadError('No se pudieron cargar tus preferencias de privacidad.');
      showToast('No se pudieron cargar las preferencias.', 'error');
    } finally {
      if (seq === settingsSeqRef.current) {
        setLoading(false);
      }
    }
  }, [user?.uid, showToast]);

  const loadBlockedUsers = useCallback(async () => {
    const seq = ++blockedSeqRef.current;
    if (!user?.uid) {
      setBlockedUsers([]);
      setBlockedError(null);
      setLoadingBlocked(false);
      return;
    }
    setLoadingBlocked(true);
    setBlockedError(null);
    try {
      const profiles = await getBlockedUsersProfiles(user.uid);
      if (seq !== blockedSeqRef.current) return;
      setBlockedUsers(profiles);
    } catch (error) {
      if (seq !== blockedSeqRef.current) return;
      console.error('Error loading blocked users:', error);
      setBlockedError('No se pudo cargar la lista de usuarios bloqueados.');
    } finally {
      if (seq === blockedSeqRef.current) {
        setLoadingBlocked(false);
      }
    }
  }, [user?.uid]);

  useEffect(() => {
    void loadSettings();
    void loadBlockedUsers();
  }, [loadSettings, loadBlockedUsers]);

  const handleUpdate = async (next: PrivacySettings) => {
    if (!user || saving || loading || loadError) return;
    const previous = settings;
    setSettings(next);
    setSaving(true);
    try {
      await updatePrivacySettings(user.uid, next);
    } catch (error) {
      console.error('Error saving privacy settings:', error);
      setSettings(previous);
      showToast('No se pudieron guardar los cambios.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUnblock = async (blockedUid: string) => {
    if (!user || pendingUnblockUid) return;
    setPendingUnblockUid(blockedUid);
    try {
      await unblockBlockedUser(user.uid, blockedUid);
      setBlockedUsers((prev) => prev.filter((item) => item.uid !== blockedUid));
      showToast('Usuario desbloqueado.', 'success');
    } catch (error) {
      console.error('Error unblocking user:', error);
      showToast('No se pudo desbloquear al usuario.', 'error');
    } finally {
      setPendingUnblockUid(null);
    }
  };

  const handlePasswordReset = async () => {
    if (saving) return;
    if (!user?.email) {
      showToast('Tu cuenta no tiene correo asociado.', 'warning');
      return;
    }
    setSaving(true);
    try {
      await resetPassword(user.email);
      showToast('Enviamos un correo para cambiar tu contraseña.', 'success');
    } catch (error) {
      console.error('Error sending reset password email:', error);
      showToast('No se pudo enviar el correo.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeSessions = async () => {
    if (!user || saving) return;
    if (
      !window.confirm(
        '¿Cerrar sesión en todos tus otros dispositivos? Deberás volver a iniciar sesión en ellos.',
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const revokeSessions = httpsCallable(functions, 'revokeUserSessions');
      await revokeSessions();
      showToast('Sesiones revocadas. Puede tardar unos minutos.', 'success', 4000);
    } catch (error) {
      console.error('Error revoking sessions:', error);
      showToast('No se pudo cerrar las sesiones.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const disabled = loading || saving || !user || !!loadError;

  const toggle = (
    key: 'allowDirectMessages' | 'showOnlineStatus' | 'showLastActive' | 'showInSearch',
  ) => handleUpdate({ ...settings, [key]: !settings[key] });

  return (
    <div className="fade-in mx-auto max-w-2xl pb-24">
      <SettingsHeader
        title="Privacidad y seguridad"
        subtitle="Quién te ve y quién te escribe"
        onBack={() => navigate(-1)}
      />

      {!user ? (
        <div className="py-10 text-center text-sm text-neutral-500">
          Inicia sesión para ajustar privacidad y seguridad.
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-neutral-500">
          <Loader2 size={16} className="animate-spin" />
          Cargando preferencias...
        </div>
      ) : (
        <div className="space-y-8">
          {loadError ? (
            <section className="space-y-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-5">
              <p className="text-sm text-red-200">{loadError}</p>
              <button
                type="button"
                onClick={() => void loadSettings()}
                className="rounded-lg border border-red-400/40 px-4 py-2 text-xs font-medium text-red-100 transition-colors hover:bg-red-500/20"
              >
                Reintentar
              </button>
            </section>
          ) : (
            <>
              <SettingsGroup title="Tu cuenta">
                <SettingsSwitch
                  icon={Lock}
                  label="Cuenta privada"
                  detail="Solo tus seguidores aprobados ven tus publicaciones"
                  checked={settings.accountVisibility === 'private'}
                  onChange={() =>
                    handleUpdate({
                      ...settings,
                      accountVisibility:
                        settings.accountVisibility === 'private' ? 'public' : 'private',
                    })
                  }
                  disabled={disabled}
                />
                <SettingsSwitch
                  icon={Search}
                  label="Aparecer en Buscar y en sugerencias"
                  detail="Si lo apagas, te encuentran por tu perfil o tus publicaciones"
                  checked={settings.showInSearch}
                  onChange={() => toggle('showInSearch')}
                  disabled={disabled}
                />
              </SettingsGroup>

              <SettingsGroup title="Mensajes" footer="Los chats que ya tienes siguen igual.">
                <SettingsSwitch
                  icon={MessageSquare}
                  label="Permitir mensajes directos"
                  detail={
                    settings.allowDirectMessages
                      ? 'Pueden escribirte quienes te siguen y quienes sigues'
                      : 'Solo pueden escribirte las personas que sigues'
                  }
                  checked={settings.allowDirectMessages}
                  onChange={() => toggle('allowDirectMessages')}
                  disabled={disabled}
                />
              </SettingsGroup>

              <SettingsGroup
                title="Actividad"
                footer="Aunque lo apagues, seguirás viendo la actividad de los demás."
              >
                <SettingsSwitch
                  icon={Circle}
                  label="Mostrar en línea"
                  detail="Otros ven cuando estás conectado"
                  checked={settings.showOnlineStatus}
                  onChange={() => toggle('showOnlineStatus')}
                  disabled={disabled}
                />
                <SettingsSwitch
                  icon={Clock}
                  label="Mostrar última vez activo"
                  detail="Otros ven cuándo te conectaste por última vez"
                  checked={settings.showLastActive}
                  onChange={() => toggle('showLastActive')}
                  disabled={disabled}
                />
              </SettingsGroup>
            </>
          )}

          <SettingsGroup title="Usuarios bloqueados">
            {loadingBlocked ? (
              <div className="flex items-center justify-center gap-2 p-5 text-xs text-neutral-400">
                <Loader2 size={14} className="animate-spin" />
                Cargando usuarios bloqueados...
              </div>
            ) : blockedError ? (
              <div className="space-y-3 p-5">
                <p className="text-sm text-red-300">{blockedError}</p>
                <button
                  type="button"
                  onClick={() => void loadBlockedUsers()}
                  className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs text-neutral-200 transition-colors hover:border-white/25"
                >
                  Reintentar
                </button>
              </div>
            ) : blockedUsers.length === 0 ? (
              <div className="flex items-center gap-3.5 px-4 py-3.5 text-sm text-neutral-500">
                <Ban size={19} className="shrink-0 text-neutral-600" />
                <span>No has bloqueado a nadie.</span>
              </div>
            ) : (
              blockedUsers.map((blocked) => {
                const isUnblocking = pendingUnblockUid === blocked.uid;
                return (
                  <div key={blocked.uid} className="flex items-center gap-3 px-4 py-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/[0.06]">
                      {blocked.photoURL && /^https?:\/\//i.test(blocked.photoURL) ? (
                        <img
                          src={blocked.photoURL}
                          alt={blocked.displayName}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <UserIcon size={18} className="text-neutral-500" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] text-white">{blocked.displayName}</div>
                      {blocked.username && (
                        <div className="truncate text-xs text-neutral-500">@{blocked.username}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleUnblock(blocked.uid)}
                      disabled={pendingUnblockUid !== null}
                      className="shrink-0 rounded-full border border-white/[0.12] px-3.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-white/25 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isUnblocking ? 'Desbloqueando...' : 'Desbloquear'}
                    </button>
                  </div>
                );
              })
            )}
          </SettingsGroup>

          <SettingsGroup title="Seguridad">
            <SettingsRow
              icon={KeyRound}
              label="Cambiar contraseña"
              detail="Te enviaremos un correo para restablecerla"
              onClick={handlePasswordReset}
              disabled={saving || !user}
            />
            <SettingsRow
              icon={Shield}
              label="Cerrar sesión en otros dispositivos"
              detail="Cierra tu sesión en todos tus otros equipos"
              onClick={handleRevokeSessions}
              disabled={saving || !user}
            />
          </SettingsGroup>
        </div>
      )}
    </div>
  );
};

export default SettingsPrivacySecurityPage;
