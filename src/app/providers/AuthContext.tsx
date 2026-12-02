import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import {
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPhoneNumber,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  updateProfile,
  sendPasswordResetEmail,
  sendEmailVerification,
  RecaptchaVerifier,
  type User,
  type ConfirmationResult,
} from 'firebase/auth';
import { deleteField, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { appleProvider, auth, googleProvider, db } from '@/shared/lib/firebase';
import { trackAppCall, trackFirestoreRead, trackFirestoreWrite } from '@/shared/lib/devMetrics';
import { COLLECTIONS } from '@/shared/lib/firestore/firestoreContract';
import { disablePushOnThisDevice } from '@/features/push/api';

// Types
interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  phoneNumber: string | null;
  emailVerified: boolean;
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  phoneCodeSent: boolean;
  isAppleSignInEnabled: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, displayName?: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  sendPhoneCode: (phoneNumber: string, recaptchaContainerId: string) => Promise<void>;
  verifyPhoneCode: (code: string) => Promise<void>;
  signOut: () => Promise<void>;
  clearError: () => void;
  resetPhoneAuth: () => void;
}

// Create context
const AuthContext = createContext<AuthContextType | null>(null);
const REDIRECT_PENDING_KEY = 'vinctus_auth_redirect_pending';
const APPLE_SIGN_IN_ENABLED = import.meta.env.VITE_ENABLE_APPLE_SIGN_IN === 'true';
/** Signing out waits at most this long for this browser to stop its push alerts. */
const PUSH_SIGN_OUT_WAIT_MS = 3000;

type RedirectProvider = 'google' | 'apple';

const setRedirectPendingFlag = (provider: RedirectProvider): void => {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(REDIRECT_PENDING_KEY, provider);
  } catch {
    // Ignore storage failures in restricted modes
  }
};

const consumeRedirectPendingFlag = (): RedirectProvider | null => {
  if (typeof window === 'undefined') return null;
  try {
    const pending = window.sessionStorage.getItem(REDIRECT_PENDING_KEY);
    if (pending === null) return null;
    window.sessionStorage.removeItem(REDIRECT_PENDING_KEY);
    // Anything other than 'apple' (including the legacy '1' flag) gets the generic messages
    return pending === 'apple' ? 'apple' : 'google';
  } catch {
    return null;
  }
};

// Installed PWA (home screen): on iOS the popup opens outside the app and never reports back, so
// sign in with a full-page redirect instead. The redirect result only survives Safari/Firefox
// storage partitioning when the auth handler is served from our own domain, i.e.
// VITE_FIREBASE_AUTH_DOMAIN is the app host (proxied to Firebase in vercel.json).
const shouldUseRedirectSignIn = (): boolean => {
  if (typeof window === 'undefined') return false;
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isStandalone && import.meta.env.VITE_FIREBASE_AUTH_DOMAIN === window.location.host;
};

// The user closed the popup, or a newer popup request replaced it: this is a cancel, not a failure
const isPopupCancelled = (code: string | undefined): boolean =>
  code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request';

const normalizeNullableString = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

// Helper to convert Firebase User to AuthUser
const mapUser = (firebaseUser: User | null): AuthUser | null => {
  if (!firebaseUser) return null;
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email,
    displayName: firebaseUser.displayName,
    photoURL: firebaseUser.photoURL,
    phoneNumber: firebaseUser.phoneNumber,
    emailVerified: firebaseUser.emailVerified,
  };
};

// Older ensureUserProfile versions wrote these with setDoc, which stores dotted keys as
// literal top-level field names instead of the nested settings fields
const LEGACY_DOTTED_SETTINGS_KEYS = ['settings.privacy', 'settings.notifications'] as const;

const ensureUserProfile = async (firebaseUser: User): Promise<void> => {
  try {
    const userRef = doc(db, COLLECTIONS.users, firebaseUser.uid);
    const publicRef = doc(db, COLLECTIONS.usersPublic, firebaseUser.uid);
    await runTransaction(db, async (transaction) => {
      trackFirestoreRead('auth.ensureUserProfile.getUser');
      const snapshot = await transaction.get(userRef);
      trackFirestoreRead('auth.ensureUserProfile.getUserPublic');
      const publicSnapshot = await transaction.get(publicRef);
      const mirror = publicSnapshot.data();

      const authDisplayName = normalizeNullableString(firebaseUser.displayName);
      const authPhotoURL = normalizeNullableString(firebaseUser.photoURL);
      const displayName = authDisplayName;
      const displayNameLowercase = displayName ? displayName.toLowerCase() : null;
      const photoURL = authPhotoURL;
      const email = firebaseUser.email ?? null;
      const phoneNumber = firebaseUser.phoneNumber ?? null;
      const defaultPrivacy = {
        accountVisibility:
          mirror?.accountVisibility === 'private' ? ('private' as const) : ('public' as const),
        allowDirectMessages: mirror?.allowDirectMessages !== false,
        showOnlineStatus: true,
        showLastActive: true,
        showInSearch: mirror?.showInSearch !== false,
        blockedUsers: [],
      };
      const defaultNotifications = {
        pushEnabled: true,
        emailEnabled: true,
        mentionsOnly: false,
        weeklyDigest: false,
        productUpdates: true,
      };

      let accountVisibility = defaultPrivacy.accountVisibility;
      let allowDirectMessages = defaultPrivacy.allowDirectMessages;
      let showInSearch = defaultPrivacy.showInSearch;
      let resolvedDisplayName: string | null = displayName;
      let resolvedDisplayNameLowercase: string | null = displayNameLowercase;
      let resolvedPhotoURL: string | null = photoURL;

      const isNewUser = !snapshot.exists();

      if (isNewUser) {
        trackFirestoreWrite('auth.ensureUserProfile.createUser');
        transaction.set(userRef, {
          uid: firebaseUser.uid,
          displayName,
          displayNameLowercase,
          email,
          photoURL,
          phoneNumber,
          reputation: 0,
          karmaGlobal: 0,
          karmaByInterest: {},
          settings: {
            privacy: defaultPrivacy,
            notifications: defaultNotifications,
          },
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const data = snapshot.data() as {
          displayName?: string | null;
          displayNameLowercase?: string | null;
          photoURL?: string | null;
          email?: string | null;
          phoneNumber?: string | null;
          settings?: {
            privacy?: {
              accountVisibility?: string;
              allowDirectMessages?: unknown;
              showInSearch?: unknown;
            };
            notifications?: Record<string, unknown>;
          };
        };
        const updates: Record<string, unknown> = {};
        const storedDisplayName = normalizeNullableString(data.displayName);
        const storedPhotoURL = normalizeNullableString(data.photoURL);

        resolvedDisplayName = storedDisplayName ?? authDisplayName;
        resolvedDisplayNameLowercase = resolvedDisplayName
          ? resolvedDisplayName.toLowerCase()
          : null;
        resolvedPhotoURL = storedPhotoURL ?? authPhotoURL;

        if (!storedDisplayName && authDisplayName) {
          updates.displayName = authDisplayName;
          updates.displayNameLowercase = authDisplayName.toLowerCase();
        } else if (
          storedDisplayName &&
          data.displayNameLowercase !== storedDisplayName.toLowerCase()
        ) {
          updates.displayNameLowercase = storedDisplayName.toLowerCase();
        }

        if (!storedPhotoURL && authPhotoURL) {
          updates.photoURL = authPhotoURL;
        }

        if (data.email !== email) {
          updates.email = email;
        }

        if (data.phoneNumber !== phoneNumber) {
          updates.phoneNumber = phoneNumber;
        }

        const privacy = data.settings?.privacy;
        if (privacy?.accountVisibility === 'public' || privacy?.accountVisibility === 'private') {
          accountVisibility = privacy.accountVisibility;
        } else {
          updates['settings.privacy.accountVisibility'] = accountVisibility;
        }
        if (typeof privacy?.allowDirectMessages === 'boolean') {
          allowDirectMessages = privacy.allowDirectMessages;
        } else {
          updates['settings.privacy.allowDirectMessages'] = allowDirectMessages;
        }
        if (typeof privacy?.showInSearch === 'boolean') {
          showInSearch = privacy.showInSearch;
        } else {
          updates['settings.privacy.showInSearch'] = showInSearch;
        }
        if (!data.settings?.notifications) {
          updates['settings.notifications'] = defaultNotifications;
        }

        if (Object.keys(updates).length > 0) {
          updates.updatedAt = serverTimestamp();
          trackFirestoreWrite('auth.ensureUserProfile.updateUser');
          // updateDoc (not setDoc) so dotted keys like 'settings.privacy' are nested field paths
          transaction.update(userRef, updates);
        }

        const strayKeys = LEGACY_DOTTED_SETTINGS_KEYS.filter((key) => key in data);
        if (strayKeys.length > 0) {
          trackFirestoreWrite('auth.ensureUserProfile.removeStrayFields');
          // setDoc treats keys as literal field names, which is what targets the stray fields
          transaction.set(
            userRef,
            Object.fromEntries(strayKeys.map((key) => [key, deleteField()])),
            {
              merge: true,
            },
          );
        }
      }

      const publicPayload: Record<string, unknown> = {
        uid: firebaseUser.uid,
        displayName: resolvedDisplayName,
        displayNameLowercase: resolvedDisplayNameLowercase,
        photoURL: resolvedPhotoURL,
        accountVisibility,
        allowDirectMessages,
        showInSearch,
        updatedAt: serverTimestamp(),
      };

      if (isNewUser && !publicSnapshot.exists()) {
        publicPayload.reputation = 0;
        publicPayload.karmaGlobal = 0;
        publicPayload.karmaByInterest = {};
      }

      trackFirestoreWrite('auth.ensureUserProfile.upsertUserPublic');
      transaction.set(publicRef, publicPayload, { merge: true });
    });
  } catch (error) {
    console.error('Error ensuring user profile:', error);
  }
};

// Helper to translate Firebase error codes to Spanish
const translateError = (code: string): string => {
  const errors: Record<string, string> = {
    'auth/email-already-in-use': 'Este correo ya esta registrado',
    'auth/invalid-email': 'Correo electronico invalido',
    'auth/operation-not-allowed': 'Operacion no permitida',
    'auth/weak-password': 'La contrasena debe tener al menos 6 caracteres',
    'auth/user-disabled': 'Esta cuenta ha sido deshabilitada',
    'auth/user-not-found': 'No existe una cuenta con este correo',
    'auth/wrong-password': 'Contrasena incorrecta',
    'auth/invalid-credential': 'Credenciales invalidas',
    'auth/too-many-requests': 'Demasiados intentos. Intenta mas tarde',
    'auth/popup-closed-by-user': 'Ventana cerrada antes de completar',
    'auth/invalid-phone-number': 'Numero de telefono invalido',
    'auth/missing-phone-number': 'Ingresa un numero de telefono',
    'auth/quota-exceeded': 'Limite de SMS excedido. Intenta mas tarde',
    'auth/invalid-verification-code': 'Código de verificación incorrecto',
    'auth/code-expired': 'El codigo ha expirado. Solicita uno nuevo',
    'auth/account-exists-with-different-credential':
      'Este correo ya esta asociado a otro metodo de acceso',
    'auth/credential-already-in-use': 'Esta credencial ya esta en uso',
    'auth/unauthorized-domain': 'Este dominio no esta autorizado para iniciar sesion',
    'auth/popup-blocked': 'El navegador bloqueo la ventana de inicio de sesion',
    'auth/network-request-failed': 'Error de conexion. Revisa tu internet e intenta de nuevo',
    'auth/user-token-expired': 'Tu sesion expiro. Vuelve a iniciar sesion',
    'auth/requires-recent-login': 'Por seguridad, vuelve a iniciar sesion para continuar',
    'auth/operation-not-supported-in-this-environment':
      'Este metodo de inicio de sesion no esta disponible en este entorno',
    'auth/web-storage-unsupported':
      'Tu navegador bloquea el almacenamiento necesario para iniciar sesion. Revisa las cookies o sal del modo privado',
  };
  return errors[code] || 'Error de autenticacion';
};

const translateAppleError = (code: string): string => {
  const appleErrors: Record<string, string> = {
    'auth/operation-not-allowed': 'Apple Sign-In no esta habilitado en Firebase Authentication.',
    'auth/unauthorized-domain':
      'Dominio no autorizado. Agrega tu dominio en Firebase Auth > Settings > Authorized domains.',
    'auth/invalid-credential':
      'Credencial Apple invalida. Revisa Service ID, Team ID, Key ID y private key en Firebase.',
    'auth/missing-or-invalid-nonce':
      'Sesion Apple invalida. Intenta de nuevo y revisa configuracion del provider.',
  };

  return appleErrors[code] || translateError(code);
};

interface AuthProviderProps {
  children: ReactNode;
}

// Provider component
export const AuthProvider = ({ children }: AuthProviderProps) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [phoneCodeSent, setPhoneCodeSent] = useState(false);

  // Store confirmation result for phone auth
  const confirmationResultRef = useRef<ConfirmationResult | null>(null);
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);

  // Listen to auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(mapUser(firebaseUser));
      setLoading(false);
      if (firebaseUser) {
        void ensureUserProfile(firebaseUser);
      }
    });

    return () => unsubscribe();
  }, []);

  // Handle redirect result (installed PWA, or Google/Apple fallback when the popup was blocked)
  useEffect(() => {
    const handleRedirectResult = async () => {
      const provider = consumeRedirectPendingFlag();
      if (!provider) {
        return;
      }
      try {
        const result = await getRedirectResult(auth);
        if (result?.user) {
          await ensureUserProfile(result.user);
        }
      } catch (err) {
        const code = (err as { code?: string }).code || '';
        setError(provider === 'apple' ? translateAppleError(code) : translateError(code));
      }
    };
    void handleRedirectResult();
  }, []);

  // Clear error
  const clearError = useCallback(() => {
    setError(null);
  }, []);

  // Reset phone auth state
  const resetPhoneAuth = useCallback(() => {
    setPhoneCodeSent(false);
    confirmationResultRef.current = null;
    if (recaptchaVerifierRef.current) {
      recaptchaVerifierRef.current.clear();
      recaptchaVerifierRef.current = null;
    }
  }, []);

  // Sign in with Google
  // Strategy: Try popup first (works on most browsers including Safari)
  // If the browser blocks the popup, fall back to redirect
  const signInWithGoogle = useCallback(async () => {
    setError(null);
    try {
      trackAppCall('auth.signInWithGoogle');
      if (shouldUseRedirectSignIn()) {
        setRedirectPendingFlag('google');
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      // Try popup first - works better on Safari/iOS than redirect
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const error = err as { code?: string };

      if (isPopupCancelled(error.code)) {
        return;
      }

      // If popup was blocked, try redirect as fallback
      if (error.code === 'auth/popup-blocked') {
        try {
          trackAppCall('auth.signInWithGoogle.redirectFallback');
          setRedirectPendingFlag('google');
          // Fallback to redirect
          await signInWithRedirect(auth, googleProvider);
          return; // Redirect will handle the rest
        } catch (redirectErr) {
          const redirectCode = (redirectErr as { code?: string }).code || '';
          setError(translateError(redirectCode));
          throw redirectErr;
        }
      }

      // For other errors, show the error message
      setError(translateError(error.code || ''));
      throw err;
    }
  }, []);

  // Sign in with Apple
  // Strategy: Try popup first, then redirect fallback when the browser blocks it.
  const signInWithApple = useCallback(async () => {
    if (!APPLE_SIGN_IN_ENABLED) {
      setError('Apple Sign-In no esta habilitado en este entorno.');
      return;
    }

    setError(null);
    try {
      trackAppCall('auth.signInWithApple');
      if (shouldUseRedirectSignIn()) {
        setRedirectPendingFlag('apple');
        await signInWithRedirect(auth, appleProvider);
        return;
      }
      await signInWithPopup(auth, appleProvider);
    } catch (err) {
      const error = err as { code?: string };

      if (isPopupCancelled(error.code)) {
        return;
      }

      if (error.code === 'auth/popup-blocked') {
        try {
          trackAppCall('auth.signInWithApple.redirectFallback');
          setRedirectPendingFlag('apple');
          await signInWithRedirect(auth, appleProvider);
          return;
        } catch (redirectErr) {
          const redirectCode = (redirectErr as { code?: string }).code || '';
          setError(translateAppleError(redirectCode));
          throw redirectErr;
        }
      }

      setError(translateAppleError(error.code || ''));
      throw err;
    }
  }, []);

  // Sign in with email/password
  const signInWithEmail = useCallback(async (email: string, password: string) => {
    setError(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      const invalidErr = Object.assign(new Error('auth/invalid-email'), {
        code: 'auth/invalid-email',
      });
      setError(translateError('auth/invalid-email'));
      throw invalidErr;
    }
    try {
      trackAppCall('auth.signInWithEmail');
      await signInWithEmailAndPassword(auth, trimmedEmail, password);
    } catch (err) {
      const code = (err as { code?: string }).code || '';
      setError(translateError(code));
      throw err;
    }
  }, []);

  // Sign up with email/password
  const signUpWithEmail = useCallback(
    async (email: string, password: string, displayName?: string) => {
      setError(null);
      const trimmedEmail = email.trim();
      const trimmedName = displayName?.trim().slice(0, 120) || '';
      if (!trimmedEmail) {
        const invalidErr = Object.assign(new Error('auth/invalid-email'), {
          code: 'auth/invalid-email',
        });
        setError(translateError('auth/invalid-email'));
        throw invalidErr;
      }
      try {
        trackAppCall('auth.signUpWithEmail');
        const result = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        // Update display name if provided
        if (trimmedName && result.user) {
          await updateProfile(result.user, { displayName: trimmedName });
        }
        // Send email verification (best-effort so profile bootstrap still completes)
        if (result.user) {
          try {
            await sendEmailVerification(result.user);
          } catch (verifyErr) {
            console.warn('Could not send verification email after signup:', verifyErr);
          }
          await ensureUserProfile(result.user);
          setUser(mapUser(result.user));
        }
      } catch (err) {
        const code = (err as { code?: string }).code || '';
        setError(translateError(code));
        throw err;
      }
    },
    [],
  );

  // Reset password (suppresses user-not-found to prevent email enumeration)
  const resetPassword = useCallback(async (email: string) => {
    setError(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      const invalidErr = Object.assign(new Error('auth/invalid-email'), {
        code: 'auth/invalid-email',
      });
      setError(translateError('auth/invalid-email'));
      throw invalidErr;
    }
    try {
      trackAppCall('auth.resetPassword');
      await sendPasswordResetEmail(auth, trimmedEmail);
    } catch (err) {
      const code = (err as { code?: string }).code || '';
      if (code === 'auth/user-not-found') {
        return;
      }
      setError(translateError(code));
      throw err;
    }
  }, []);

  // Send phone verification code
  const sendPhoneCode = useCallback(
    async (phoneNumber: string, recaptchaContainerId: string) => {
      setError(null);
      try {
        trackAppCall('auth.sendPhoneCode');
        // Clean up previous verifier if exists
        if (recaptchaVerifierRef.current) {
          recaptchaVerifierRef.current.clear();
        }

        // Create new reCAPTCHA verifier
        recaptchaVerifierRef.current = new RecaptchaVerifier(auth, recaptchaContainerId, {
          size: 'invisible',
          callback: () => {
            // reCAPTCHA solved
          },
        });

        // Send SMS
        const confirmationResult = await signInWithPhoneNumber(
          auth,
          phoneNumber,
          recaptchaVerifierRef.current,
        );
        confirmationResultRef.current = confirmationResult;
        setPhoneCodeSent(true);
      } catch (err) {
        const code = (err as { code?: string }).code || '';
        setError(translateError(code));
        resetPhoneAuth();
        throw err;
      }
    },
    [resetPhoneAuth],
  );

  // Verify phone code
  const verifyPhoneCode = useCallback(
    async (code: string) => {
      setError(null);
      if (!confirmationResultRef.current) {
        setError('Primero solicita un codigo de verificacion');
        return;
      }
      try {
        trackAppCall('auth.verifyPhoneCode');
        await confirmationResultRef.current.confirm(code);
        resetPhoneAuth();
      } catch (err) {
        const code = (err as { code?: string }).code || '';
        setError(translateError(code));
        throw err;
      }
    },
    [resetPhoneAuth],
  );

  // Sign out
  const signOut = useCallback(async () => {
    setError(null);
    try {
      trackAppCall('auth.signOut');
      // While still signed in: this browser stops getting the account's push alerts.
      await Promise.race([
        disablePushOnThisDevice().catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, PUSH_SIGN_OUT_WAIT_MS)),
      ]);
      await firebaseSignOut(auth);
      resetPhoneAuth();
    } catch (err) {
      const code = (err as { code?: string }).code || '';
      setError(translateError(code));
      throw err;
    }
  }, [resetPhoneAuth]);

  // Memoize context value
  const value = useMemo<AuthContextType>(
    () => ({
      user,
      loading,
      error,
      phoneCodeSent,
      isAppleSignInEnabled: APPLE_SIGN_IN_ENABLED,
      signInWithGoogle,
      signInWithApple,
      signInWithEmail,
      signUpWithEmail,
      resetPassword,
      sendPhoneCode,
      verifyPhoneCode,
      signOut,
      clearError,
      resetPhoneAuth,
    }),
    [
      user,
      loading,
      error,
      phoneCodeSent,
      signInWithGoogle,
      signInWithApple,
      signInWithEmail,
      signUpWithEmail,
      resetPassword,
      sendPhoneCode,
      verifyPhoneCode,
      signOut,
      clearError,
      resetPhoneAuth,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

// Custom hook
export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export default AuthContext;
