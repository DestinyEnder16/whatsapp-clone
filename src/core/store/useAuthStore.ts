// src/core/store/useAuthStore.ts
import { clearAccountQueries } from '@/core/lib/accountQuery';
import { queryClient } from '@/core/lib/queryClient';
import { secureAuthStorage } from '@/core/storage/mmkv';
import { useNavigationStore } from '@/core/store/useNavigationStore';
import { useNotificationStore } from '@/core/store/useNotificationStore';
import {
  invalidateAuthSession,
  revokeAuthSession,
} from '@/services/api/authSession';
import type { components } from '@/services/api/schema';
import {
  registerForPushNotificationsAsync,
  unregisterPushDeviceAsync,
} from '@/services/notifications';
import { create } from 'zustand';
import {
  createJSONStorage,
  persist,
  type StateStorage,
} from 'zustand/middleware';

// Extract the user type definition directly from the OpenAPI backend schema
type User = components['schemas']['UserResponseDto'];

const AUTH_STORAGE_NAME = 'auth-storage';

// --- Protecting the saved sign-in when it cannot be read ---------------------
//
// If the saved sign-in cannot be read (a transient keychain/SecureStore error),
// the app carries on signed out. But zustand's persist writes the WHOLE state
// after every change - including the "hydration finished" flag - so doing that
// with the empty defaults in memory would overwrite the credentials that are
// still safely on disk, turning a recoverable read error into a permanent
// sign-out. So while the read has failed, writes to the saved sign-in are
// suspended. They resume only when:
//   * the user explicitly signs in (replacing it) or signs out (clearing it), or
//   * a later read succeeds and the saved sign-in is restored.
let persistenceSuspended = false;
let restoreTimer: ReturnType<typeof setTimeout> | null = null;
const RESTORE_RETRY_DELAYS_MS = [1000, 3000, 8000];

function resumePersistence() {
  persistenceSuspended = false;
  if (restoreTimer) {
    clearTimeout(restoreTimer);
    restoreTimer = null;
  }
}

/** The real storage, with writes held back while persistence is suspended. */
const guardedAuthStorage: StateStorage = {
  getItem: (name) => secureAuthStorage.getItem(name),
  setItem: (name, value) =>
    persistenceSuspended ? undefined : secureAuthStorage.setItem(name, value),
  removeItem: (name) =>
    persistenceSuspended ? undefined : secureAuthStorage.removeItem(name),
};

type PersistedAuth = Pick<
  AuthState,
  'accessToken' | 'refreshToken' | 'user' | 'isAuthenticated'
>;

function readPersistedAuth(raw: string): PersistedAuth | null {
  try {
    const saved = JSON.parse(raw)?.state;
    if (!saved || typeof saved !== 'object') return null;
    return {
      accessToken:
        typeof saved.accessToken === 'string' ? saved.accessToken : null,
      refreshToken:
        typeof saved.refreshToken === 'string' ? saved.refreshToken : null,
      user: saved.user && typeof saved.user === 'object' ? saved.user : null,
      isAuthenticated: saved.isAuthenticated === true,
    };
  } catch {
    return null;
  }
}

/**
 * Try again to restore the saved sign-in after a failed read. Resolves true
 * when there is nothing left to recover (restored, nothing was saved, or the
 * user already signed in/out) and false when the saved sign-in is still
 * unreadable. The saved sign-in is never modified by a failed attempt.
 */
async function restoreSavedSession(): Promise<boolean> {
  if (!persistenceSuspended) return true;

  let raw: string | null;
  try {
    raw = await secureAuthStorage.getItem(AUTH_STORAGE_NAME);
  } catch (error) {
    console.warn('Still could not restore saved sign-in:', error);
    return false;
  }

  // The user may have signed in or out while the read was running. That
  // explicit action wins; do not put the older saved session over it.
  if (!persistenceSuspended) return true;

  const saved = raw === null ? null : readPersistedAuth(raw);
  if (raw !== null && !saved) {
    console.warn('Saved sign-in is not readable; it was left untouched.');
    return false;
  }

  resumePersistence();
  useAuthStore.setState({ ...(saved ?? {}), hydrationError: false });
  return true;
}

function scheduleRestoreRetry(attempt = 0) {
  if (!persistenceSuspended || attempt >= RESTORE_RETRY_DELAYS_MS.length) return;
  restoreTimer = setTimeout(async () => {
    restoreTimer = null;
    const restored = await restoreSavedSession();
    if (!restored) scheduleRestoreRetry(attempt + 1);
  }, RESTORE_RETRY_DELAYS_MS[attempt]);
  // Never keep a test process (or Node) alive just for a retry.
  (restoreTimer as { unref?: () => void }).unref?.();
}

interface AuthState {
  // --- Persisted State ---
  accessToken: string | null;
  refreshToken: string | null;
  user: User | null;
  isAuthenticated: boolean;
  refreshStatus: 'idle' | 'retrying' | 'recoverable-error';

  // --- Runtime / Hydration State ---
  /**
   * Indicates whether persisted storage (AsyncStorage) has finished loading
   * into memory. This prevent route flickers on app launch.
   */
  hasHydrated: boolean;
  /**
   * True while the saved sign-in could not be read. The app carries on signed
   * out, but the saved credentials on disk are left untouched until a retry
   * succeeds or the user signs in or out.
   */
  hydrationError: boolean;

  // --- Actions ---
  /** Stores tokens and user payload upon successful login or registration */
  setAuth: (accessToken: string, refreshToken: string, user: User) => void;

  /** Updates only the user profile (e.g. after editing name or uploading photo) */
  setUser: (user: User) => void;

  /** Clears all auth data and tokens (used during sign out) */
  logout: () => void;

  /** Updates the hydration status once storage is loaded */
  setHasHydrated: (state: boolean) => void;
  setRefreshStatus: (status: AuthState['refreshStatus']) => void;

  /** Retry reading a saved sign-in that could not be read. */
  restoreSavedSession: () => Promise<boolean>;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      // Default initial state (before hydration or when logged out)
      accessToken: null,
      refreshToken: null,
      user: null,
      isAuthenticated: false,
      refreshStatus: 'idle',
      hasHydrated: false,
      hydrationError: false,

      // Called when user logs in or completes OTP verification
      setAuth: (accessToken, refreshToken, user) =>
        (() => {
          // An explicit sign-in replaces whatever was saved, so saving resumes.
          resumePersistence();
          // Signing in as a different account without an explicit logout must
          // still end the previous session's in-flight work.
          const previousUserId = useAuthStore.getState().user?.id;
          if (previousUserId && previousUserId !== user.id) {
            invalidateAuthSession();
          }
          const notifications = useNotificationStore.getState();
          notifications.setRegistrationStatus(
            notifications.registeredAccountId === user.id
              ? notifications.registrationStatus
              : 'unregistered'
          );
          if (notifications.registeredAccountId !== user.id) {
            notifications.setRegisteredAccountId(null);
          }
          const result = set({
            accessToken,
            refreshToken,
            user,
            isAuthenticated: true,
            refreshStatus: 'idle',
            hydrationError: false,
          });
          if (
            notifications.permissionStatus === 'granted' &&
            (notifications.expoPushToken ||
              notifications.registrationStatus !== 'registered')
          ) {
            void registerForPushNotificationsAsync(user.id);
          }
          return result;
        })(),

      // Called when user updates their profile name or avatar
      setUser: (user) => set({ user }),

      // Called when user signs out: resets all auth fields back to null/false
      logout: () => {
        const { refreshToken, accessToken, user } = useAuthStore.getState();
        // Signing out clears the saved sign-in, so saving resumes - but only if
        // there was a session in memory to sign out of. A stray logout while
        // the saved sign-in is merely unreadable must not erase it.
        if (refreshToken || accessToken || user) resumePersistence();
        invalidateAuthSession();
        clearAccountQueries(queryClient);
        unregisterPushDeviceAsync().catch(() => {});
        revokeAuthSession(refreshToken).catch(() => {});
        set({
          accessToken: null,
          refreshToken: null,
          user: null,
          isAuthenticated: false,
          refreshStatus: 'idle',
        });
        useNotificationStore.getState().setRegisteredAccountId(null);
        useNotificationStore.getState().setRegistrationStatus('unregistered');
        // A chat destination remembered for the ended session must not be
        // opened by whoever signs in next.
        useNavigationStore.getState().clearPendingDestination();
      },

      // Marks hydration as complete so navigation guards can safely redirect
      setHasHydrated: (state) => set({ hasHydrated: state }),
      setRefreshStatus: (refreshStatus) => set({ refreshStatus }),
      restoreSavedSession,
    }),
    {
      // Key name under which auth data is saved in MMKV
      name: 'auth-storage',

      // Synchronous JSI storage adapter (wraps MMKV)
      storage: createJSONStorage(() => guardedAuthStorage),

      // Only save tokens and user to storage; exclude runtime flags like `hasHydrated`
      partialize: (state) => ({
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        user: state.user,
        isAuthenticated: state.isAuthenticated,
      }),

      // Callback triggered when AsyncStorage finishes restoring state into memory
      onRehydrateStorage: () => (state, error) => {
        if (!error) {
          state?.setHasHydrated(true);
        } else {
          // Unreadable storage must not leave the app on the splash screen
          // forever: continue signed out. Suspend saving FIRST, otherwise
          // marking hydration finished would persist the empty defaults over
          // the credentials that are still on disk. Then keep retrying.
          console.warn('Could not restore saved sign-in:', error);
          persistenceSuspended = true;
          queueMicrotask(() => {
            useAuthStore.setState({ hasHydrated: true, hydrationError: true });
            scheduleRestoreRetry();
          });
        }
      },
    }
  )
);
