// Tests for the analytics service itself: which account an event is credited
// to, what happens around login, logout and SDK failures, which builds send
// anything, and what an error is reported as. The auth store is real; the
// Firebase SDK is faked and, like the real one, credits an event to whoever was
// last passed to setUserId.
import { captureSessionOwner } from '@/core/session/sessionOwner';
import { useAuthStore } from '@/core/store/useAuthStore';
import {
  failureReason,
  InvalidFileError,
  startAnalytics,
  trackEvent,
} from '@/services/analytics';
import { getAnalyticsPolicy } from '@/services/analytics/policy';
import { toApiError } from '@/services/api/apiError';
import {
  clearSent,
  currentUserId,
  firebaseAnalyticsModule as firebase,
  flushAnalytics,
  sentEvents,
} from '../test-utils/analyticsFake';
import { signIn, signOut, switchAccount } from '../test-utils/authSession';

jest.mock('@react-native-firebase/analytics', () =>
  require('../test-utils/analyticsFake').firebaseAnalyticsModule,
);
jest.mock('@/services/analytics/sdk', () =>
  jest.requireActual('../src/services/analytics/sdk.android'),
);
jest.mock('@/core/storage/mmkv', () => require('../test-utils/mmkvMock'));
jest.mock('@/services/notifications', () =>
  require('../test-utils/authSession').notificationsMock(),
);
jest.mock('@/services/api/authSession', () =>
  require('../test-utils/authSession').authSessionMock(),
);

const users = () => sentEvents().map((event) => event.userId);
const silenceWarnings = () =>
  jest.spyOn(console, 'warn').mockImplementation(() => {});

// Runs first: this module instance has sent nothing yet.
test('saved auth is restored before the first user ID is set, and the build is labelled', async () => {
  useAuthStore.setState({ hasHydrated: false });
  startAnalytics();
  startAnalytics(); // a second call (Fast Refresh) changes nothing
  await flushAnalytics();
  expect(firebase.setUserId).not.toHaveBeenCalled();

  useAuthStore.setState({ hasHydrated: true });
  await flushAnalytics();

  // Signed out: whoever used this phone before is cleared.
  expect(firebase.setUserId.mock.calls).toEqual([['analytics', null]]);
  expect(firebase.setDefaultEventParameters).toHaveBeenCalledWith('analytics', {
    app_env: 'development',
  });
  expect(firebase.setAnalyticsCollectionEnabled).toHaveBeenCalledWith('analytics', true);
});

describe('who an event belongs to', () => {
  beforeEach(async () => {
    signOut();
    await flushAnalytics();
    clearSent();
    jest.clearAllMocks();
  });

  test('signed-out, A, signed-out and B events each go to the right user', async () => {
    trackEvent('onboarding_started', {});
    signIn('A');
    trackEvent('login', { method: 'phone_otp', profile: 'complete' });
    trackEvent('logout', {}); // logged just before the session ends
    signOut();
    trackEvent('onboarding_started', {});
    signIn('B');
    trackEvent('login', { method: 'phone_otp', profile: 'complete' });
    await flushAnalytics();

    expect(users()).toEqual([null, 'A', 'A', null, 'B']);
  });

  test('logout clears the user ID even when no event follows', async () => {
    signIn('A');
    await flushAnalytics();
    expect(currentUserId()).toBe('A');
    signOut();
    await flushAnalytics();
    expect(currentUserId()).toBeNull();
  });

  test('a token refresh or profile edit does not set the user ID again', async () => {
    signIn('A');
    signIn('A');
    useAuthStore.getState().setUser({ ...useAuthStore.getState().user!, displayName: 'New' as any });
    await flushAnalytics();
    expect(firebase.setUserId).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['B signs in', 'B'],
    ['A signs in again', 'A'],
  ])("work that finishes after %s is not logged for the new session", async (_label, next) => {
    signIn('A');
    const owner = captureSessionOwner();
    switchAccount(next);
    trackEvent('otp_requested', { request: 'first' }, owner);
    await flushAnalytics();
    expect(sentEvents()).toEqual([]);
  });

  test("if the user ID cannot be set, B's event is dropped, not credited to A, and the next one recovers", async () => {
    signIn('A');
    await flushAnalytics();
    const warn = silenceWarnings();
    firebase.setUserId
      .mockRejectedValueOnce(new Error('native failure')) // logout
      .mockRejectedValueOnce(new Error('native failure')) // login
      .mockRejectedValueOnce(new Error('native failure')); // first event
    switchAccount('B');
    trackEvent('onboarding_started', {});
    await flushAnalytics();
    expect(sentEvents()).toEqual([]);

    trackEvent('logout', {});
    await flushAnalytics();
    expect(sentEvents()).toEqual([{ userId: 'B', name: 'logout', params: {} }]);
    warn.mockRestore();
  });
});

describe('which builds send analytics', () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = { ...process.env };
  const setDev = (value: boolean) => {
    (globalThis as any).__DEV__ = value;
  };
  afterEach(() => {
    setDev(true);
    env.EXPO_PUBLIC_ANALYTICS_IN_DEV = saved.EXPO_PUBLIC_ANALYTICS_IN_DEV;
    delete env.EXPO_PUBLIC_APP_ENV;
  });

  test.each([
    // dev bundle, EXPO_PUBLIC_APP_ENV, opted in -> label, sends
    [true, undefined, undefined, 'development', false],
    [true, undefined, 'true', 'development', true],
    [true, 'production', undefined, 'development', false],
    [false, 'development', undefined, 'development', false],
    [false, 'preview', undefined, 'preview', true],
    [false, 'production', undefined, 'production', true],
    [false, undefined, undefined, 'production', true],
  ])('dev=%s env=%s optIn=%s -> %s, sends: %s', (dev, appEnv, optIn, environment, collectionEnabled) => {
    setDev(dev);
    delete env.EXPO_PUBLIC_APP_ENV;
    delete env.EXPO_PUBLIC_ANALYTICS_IN_DEV;
    if (appEnv) env.EXPO_PUBLIC_APP_ENV = appEnv;
    if (optIn) env.EXPO_PUBLIC_ANALYTICS_IN_DEV = optIn;
    expect(getAnalyticsPolicy()).toEqual({ environment, collectionEnabled });
  });

  test('nothing is sent while collection is off', async () => {
    delete env.EXPO_PUBLIC_ANALYTICS_IN_DEV;
    clearSent();
    trackEvent('onboarding_started', {});
    await flushAnalytics();
    expect(sentEvents()).toEqual([]);
  });
});

describe('failureReason', () => {
  test.each([
    [400, 'invalid_request'],
    [401, 'not_allowed'],
    [403, 'not_allowed'],
    [404, 'not_found'],
    [429, 'rate_limited'],
    [503, 'server_error'],
  ])('HTTP %s is %s, whatever the message says', (status, reason) => {
    const error = toApiError({ message: 'network +2348012345678' }, { status }, 'x');
    expect(error.message).toBe('network +2348012345678');
    expect(failureReason(error)).toBe(reason);
  });

  test.each([
    [new TypeError('Network request failed'), 'network'],
    [new InvalidFileError('too big'), 'invalid_file'],
    [toApiError(undefined, undefined, 'Something broke'), 'unknown'],
    [undefined, 'unknown'],
  ])('%s is %s', (error, reason) => {
    expect(failureReason(error)).toBe(reason);
  });
});
