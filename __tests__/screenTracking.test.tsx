// Tests for Analytics screen views (A1): one per visit to a screen the user can
// see, named by route template so no conversation ID or phone number is sent.
// The real hook, queue and Android adapter are used; the SDK is faked.
import { readdirSync } from 'fs';
import { join, relative, sep } from 'path';
import { renderHook } from '@testing-library/react-native';
import { usePathname, useSegments } from 'expo-router';
import { useScreenTracking } from '@/services/analytics';
import { screenNameFromSegments } from '@/services/analytics/screenName';
import {
  clearSent,
  firebaseAnalyticsModule,
  flushAnalytics,
  sentParams,
  sentScreens,
} from '../test-utils/analyticsFake';
import { setAppState } from '../test-utils/appState';

jest.mock('@react-native-firebase/analytics', () =>
  require('../test-utils/analyticsFake').firebaseAnalyticsModule,
);
// Jest resolves iOS files by default; use the Android implementation.
jest.mock('@/services/analytics/sdk', () =>
  jest.requireActual('../src/services/analytics/sdk.android'),
);
jest.mock('@/core/store/useAuthStore', () => {
  const { create } = require('zustand');
  return { useAuthStore: create(() => ({ user: { id: 'A' } })) };
});
jest.mock('expo-router', () => ({
  usePathname: jest.fn(),
  useSegments: jest.fn(),
}));

const goTo = (segments: string[], pathname: string) => {
  (useSegments as jest.Mock).mockReturnValue(segments);
  (usePathname as jest.Mock).mockReturnValue(pathname);
};
const CHAT = ['chat', '[id]'];

const track = async (canShowRoute?: boolean) => {
  const hook = await renderHook(
    (props: { canShowRoute?: boolean }) => useScreenTracking(props.canShowRoute),
    { initialProps: { canShowRoute } },
  );
  await flushAnalytics();
  return {
    rerender: async (next?: boolean) => {
      await hook.rerender({ canShowRoute: next });
      await flushAnalytics();
    },
  };
};

beforeEach(() => {
  clearSent();
  setAppState('active');
});

describe('names', () => {
  test.each([
    [[], null],
    [['(tabs)'], 'chats'],
    [['(tabs)', 'index'], 'chats'],
    [['(tabs)', 'call'], 'call'],
    [['(auth)', 'verify-otp'], 'verify-otp'],
    [['onboarding'], 'onboarding'],
    [['settings', 'privacy'], 'settings/privacy'],
    [CHAT, 'chat/[id]'],
    [['chat', '3f2b8c1e-7d44-4a1e-9b0a-1c2d3e4f5a6b'], 'chat/[id]'],
    [['+not-found'], 'not-found'],
    [['call-me', '+2348012345678'], 'not-found'],
  ])('%j is named %s', (segments, expected) => {
    expect(screenNameFromSegments(segments)).toBe(expected);
  });

  test('every route file in src/app has its own name', () => {
    const root = join(__dirname, '../src/app');
    const routes = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((file) => file.isFile() && !file.name.startsWith('_layout'))
      .map((file) =>
        relative(root, join(file.parentPath, file.name))
          .split(sep)
          .join('/')
          .replace(/\.tsx$/, ''),
      )
      .filter((route) => route !== 'index');
    const names = routes.map((route) => screenNameFromSegments(route.split('/')));

    expect(routes.length).toBeGreaterThan(0);
    expect(names).not.toContain('not-found');
    expect(names).not.toContain(null);
    expect(new Set(names).size).toBe(routes.length);
  });
});

describe('visits', () => {
  test('logs each visited route once, including chat to chat, without IDs', async () => {
    goTo(['(tabs)'], '/');
    const { rerender } = await track();
    await rerender();
    expect(sentScreens()).toEqual(['chats']);

    goTo(CHAT, '/chat/a');
    await rerender();
    goTo(CHAT, '/chat/b');
    await rerender();

    expect(sentScreens()).toEqual(['chats', 'chat/[id]', 'chat/[id]']);
    expect(sentParams('screen_view')[2]).toEqual({
      screen_name: 'chat/[id]',
      screen_class: 'chat/[id]',
    });
  });

  test('going back to an earlier screen is a new visit', async () => {
    goTo(['(tabs)'], '/');
    const { rerender } = await track();
    goTo(CHAT, '/chat/a');
    await rerender();
    goTo(['(tabs)'], '/');
    await rerender();
    expect(sentScreens()).toEqual(['chats', 'chat/[id]', 'chats']);
  });

  test('a route that changes in the background is logged only when the app returns', async () => {
    goTo(['(tabs)'], '/');
    const { rerender } = await track();

    setAppState('background');
    goTo(['settings', 'privacy'], '/settings/privacy');
    await rerender();
    expect(sentScreens()).toEqual(['chats']);

    setAppState('active');
    await flushAnalytics();
    expect(sentScreens()).toEqual(['chats', 'settings/privacy']);
  });

  test('an app started in the background logs nothing until it is opened', async () => {
    setAppState('background');
    goTo(['(tabs)'], '/');
    await track();
    expect(sentScreens()).toEqual([]);

    setAppState('active');
    await flushAnalytics();
    expect(sentScreens()).toEqual(['chats']);
  });

  test('returning to the same chat is a new visit, counted once', async () => {
    goTo(CHAT, '/chat/a');
    const { rerender } = await track();

    setAppState('background');
    setAppState('active');
    await rerender();
    await rerender();
    expect(sentScreens()).toEqual(['chat/[id]', 'chat/[id]']);
  });

  test('a system sheet over the app (inactive) does not end the visit', async () => {
    goTo(CHAT, '/chat/a');
    await track();
    setAppState('inactive');
    setAppState('active');
    await flushAnalytics();
    expect(sentScreens()).toEqual(['chat/[id]']);
  });

  test('a route that cannot be shown is not logged until it can', async () => {
    goTo(CHAT, '/chat/a');
    const { rerender } = await track(false);
    expect(sentScreens()).toEqual([]);

    await rerender(true);
    expect(sentScreens()).toEqual(['chat/[id]']);
  });

  test('the redirect-only root route is not logged', async () => {
    goTo([], '/');
    await track();
    expect(sentScreens()).toEqual([]);
  });

  test.each([
    ['throws', () => { throw new Error('no Firebase app'); }],
    ['rejects', () => Promise.reject(new Error('native failure'))],
  ])('an SDK that %s does not reach the app or stop later events', async (_how, fail) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    firebaseAnalyticsModule.logScreenView.mockImplementationOnce(fail as any);
    goTo(['onboarding'], '/onboarding');
    const { rerender } = await track();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();

    goTo(['(tabs)'], '/');
    await rerender();
    expect(sentScreens()).toEqual(['chats']);
  });
});
