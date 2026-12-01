// Tests for how the saved sign-in is written and restored, using the REAL auth
// store and the REAL storage adapter on top of a controllable fake native layer.
//
// F11: with A's native save still running, A signs out and B signs in. B's save
// must not be overtaken by A's: memory AND disk must say B, and a fresh launch
// must restore B (and B's refresh token), never A.
//
// F12: if reading the saved sign-in fails once, the app carries on signed out
// but must NOT overwrite the saved credentials with empty defaults (that turned a
// recoverable read error into a permanent sign-out). It retries, and the
// original credentials survive and are restored.
//
// Only the native SecureStore/MMKV, push and the logout request are faked.
import {
  fake,
  releaseAllNewestFirst,
  resetSecureStoreFake,
  savedAuth,
  savedUserId,
  settle,
} from '../test-utils/secureStoreFake';

jest.mock('expo-secure-store', () =>
  require('../test-utils/secureStoreFake').secureStoreModule,
);
jest.mock('react-native-mmkv', () =>
  require('../test-utils/secureStoreFake').mmkvModule,
);
// Inline (not test-utils/authSession): that helper loads React Native Testing
// Library, which cannot be loaded again inside jest.isolateModules.
jest.mock('@/services/notifications', () => ({
  registerForPushNotificationsAsync: jest.fn(() => Promise.resolve()),
  unregisterPushDeviceAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/services/api/authSession', () => ({
  ...jest.requireActual('@/services/api/authSession'),
  revokeAuthSession: jest.fn(() => Promise.resolve()),
}));

const KEY = 'auth-storage';
const user = (id: string) =>
  ({ id, phoneNumber: '+2348012345678', profileComplete: true }) as any;

/** One app launch: a brand-new copy of the store reading the same "disk". */
async function launch() {
  let store!: typeof import('@/core/store/useAuthStore').useAuthStore;
  jest.isolateModules(() => {
    store = require('@/core/store/useAuthStore').useAuthStore;
  });
  await settle();
  return store;
}

const nativeWrites = () => fake.calls.filter((call) => call.kind !== 'read');

// Timers are fake for every test: after a failed read the store schedules
// retries (1s, 3s, 8s later). With real timers an earlier test's store could
// retry during a LATER test, or after the file has finished. Fake timers only
// fire when a test advances the clock on purpose.
const fakeTimers: Parameters<typeof jest.useFakeTimers>[0] = {
  doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'],
};

let warn: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers(fakeTimers);
  resetSecureStoreFake();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  jest.useRealTimers();
});

describe('F11 · saved sign-in is written in order', () => {
  test('A signs out and B signs in while A is still being saved: B ends up on disk', async () => {
    const store = await launch();
    expect(store.getState().hasHydrated).toBe(true);

    fake.holdWrites = true; // native saves now finish only when released
    store.getState().setAuth('access-A', 'refresh-A', user('A'));
    await settle();
    store.getState().logout();
    store.getState().setAuth('access-B', 'refresh-B', user('B'));

    // Finish the native calls the adversarial way (newest first).
    await releaseAllNewestFirst();

    expect(store.getState().user?.id).toBe('B'); // memory
    expect(savedUserId()).toBe('B'); // disk
    expect(JSON.parse(fake.disk.get(KEY)!).state.refreshToken).toBe(
      'refresh-B',
    );
  });

  test('a fresh launch restores B and B’s refresh token, never A', async () => {
    const store = await launch();
    fake.holdWrites = true;
    store.getState().setAuth('access-A', 'refresh-A', user('A'));
    await settle();
    store.getState().logout();
    store.getState().setAuth('access-B', 'refresh-B', user('B'));
    await releaseAllNewestFirst();

    fake.holdWrites = false;
    const relaunched = await launch();

    expect(relaunched.getState().isAuthenticated).toBe(true);
    expect(relaunched.getState().user?.id).toBe('B');
    expect(relaunched.getState().refreshToken).toBe('refresh-B');
  });

  test('a rotated refresh token is not overtaken by the older one', async () => {
    const store = await launch();
    fake.holdWrites = true;
    store.getState().setAuth('access-1', 'refresh-1', user('A'));
    await settle();
    // The server rotates the token a moment later (same account).
    store.getState().setAuth('access-2', 'refresh-2', user('A'));
    await releaseAllNewestFirst();

    expect(JSON.parse(fake.disk.get(KEY)!).state.refreshToken).toBe('refresh-2');
  });

  test('signing out really clears what was saved', async () => {
    const store = await launch();
    store.getState().setAuth('access-A', 'refresh-A', user('A'));
    await settle();
    expect(savedUserId()).toBe('A');

    store.getState().logout();
    await settle();

    // Persist saves the signed-out state: no user, no tokens.
    expect(JSON.parse(fake.disk.get(KEY)!).state).toMatchObject({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });
  });
});

describe('F12 · a failed read must not erase the saved sign-in', () => {
  const original = savedAuth('A');
  // Read 1 is the one-time migration check (succeeds); read 2 is the real read.
  const failTheAuthReadOnce = () => {
    fake.disk.set(KEY, original);
    fake.failReadNumbers = [2];
  };

  test('carries on signed out, and the saved credentials stay on disk untouched', async () => {
    failTheAuthReadOnce();

    const store = await launch();

    // Nothing was written over the saved sign-in.
    expect(fake.disk.get(KEY)).toBe(original);
    expect(nativeWrites()).toEqual([]);
    // The app is usable (not stuck on the splash screen) but signed out.
    expect(store.getState().hasHydrated).toBe(true);
    expect(store.getState().isAuthenticated).toBe(false);
    expect(store.getState().hydrationError).toBe(true);
  });

  test('retrying restores the original credentials, and they survive on disk', async () => {
    failTheAuthReadOnce();
    const store = await launch();

    expect(await store.getState().restoreSavedSession()).toBe(true);
    await settle();

    expect(store.getState().isAuthenticated).toBe(true);
    expect(store.getState().user?.id).toBe('A');
    expect(store.getState().refreshToken).toBe('refresh-A');
    expect(store.getState().hydrationError).toBe(false);
    expect(savedUserId()).toBe('A');

    // A later launch still finds them.
    const relaunched = await launch();
    expect(relaunched.getState().user?.id).toBe('A');
    expect(relaunched.getState().refreshToken).toBe('refresh-A');
  });

  test('a retry that fails again changes nothing; a later one still works', async () => {
    fake.disk.set(KEY, original);
    fake.failReadNumbers = [2, 3];
    const store = await launch();

    expect(await store.getState().restoreSavedSession()).toBe(false);
    await settle();
    expect(fake.disk.get(KEY)).toBe(original);
    expect(store.getState().isAuthenticated).toBe(false);

    expect(await store.getState().restoreSavedSession()).toBe(true);
    expect(store.getState().user?.id).toBe('A');
  });

  test('retries on its own, so a temporary failure heals without user action', async () => {
    failTheAuthReadOnce();
    const store = await launch();
    expect(store.getState().isAuthenticated).toBe(false);

    await jest.advanceTimersByTimeAsync(1000);
    await settle();

    expect(store.getState().isAuthenticated).toBe(true);
    expect(store.getState().user?.id).toBe('A');
    expect(savedUserId()).toBe('A');
  });

  test('signing in while it is unreadable replaces it, and a late retry does not bring A back', async () => {
    failTheAuthReadOnce();
    const store = await launch();

    store.getState().setAuth('access-B', 'refresh-B', user('B'));
    await settle();
    expect(savedUserId()).toBe('B'); // an explicit sign-in replaces the saved one

    expect(await store.getState().restoreSavedSession()).toBe(true);
    await settle();

    expect(store.getState().user?.id).toBe('B');
    expect(savedUserId()).toBe('B');
  });

  test('a stray sign-out while nothing is signed in does not erase the saved sign-in', async () => {
    failTheAuthReadOnce();
    const store = await launch();

    store.getState().logout();
    await settle();

    expect(fake.disk.get(KEY)).toBe(original);
  });

  test('a corrupt saved value is left alone rather than overwritten', async () => {
    fake.disk.set(KEY, '{not json');
    const store = await launch();
    await settle();

    expect(fake.disk.get(KEY)).toBe('{not json');
    expect(nativeWrites()).toEqual([]);
    expect(store.getState().hasHydrated).toBe(true);
    expect(store.getState().isAuthenticated).toBe(false);
    expect(await store.getState().restoreSavedSession()).toBe(false);
  });

  test('a failed migration read is retried instead of failing every later read', async () => {
    fake.disk.set(KEY, original);
    fake.failReadNumbers = [1]; // the migration check itself fails
    const store = await launch();
    expect(fake.disk.get(KEY)).toBe(original);

    expect(await store.getState().restoreSavedSession()).toBe(true);

    expect(store.getState().user?.id).toBe('A');
  });
});

describe('normal start-up is unchanged', () => {
  test('restores a readable saved sign-in', async () => {
    fake.disk.set(KEY, savedAuth('A'));
    const store = await launch();

    expect(store.getState().hasHydrated).toBe(true);
    expect(store.getState().hydrationError).toBe(false);
    expect(store.getState().user?.id).toBe('A');
  });

  test('starts signed out when nothing is saved', async () => {
    const store = await launch();

    expect(store.getState().hasHydrated).toBe(true);
    expect(store.getState().isAuthenticated).toBe(false);
  });

  test('moves a sign-in saved by an older version into SecureStore', async () => {
    fake.legacy.set(KEY, savedAuth('A'));
    const store = await launch();

    expect(store.getState().user?.id).toBe('A');
    expect(fake.disk.get(KEY)).toBe(savedAuth('A'));
    expect(fake.legacy.has(KEY)).toBe(false);
  });
});
