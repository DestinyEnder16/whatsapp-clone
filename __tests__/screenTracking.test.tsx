// Tests for Analytics screen views: one per visible route change, named by
// route template so no conversation ID or phone number is ever sent.
import { renderHook } from '@testing-library/react-native';
import { getAnalytics, logScreenView } from '@react-native-firebase/analytics';
import { usePathname, useSegments } from 'expo-router';
import { useScreenTracking } from '@/services/analytics';
import { screenNameFromSegments } from '@/services/analytics/screenName';

jest.mock('@react-native-firebase/analytics', () => ({
  getAnalytics: jest.fn(() => 'analytics'),
  logScreenView: jest.fn(() => Promise.resolve()),
}));
// Jest resolves iOS files by default; use the Android implementation.
jest.mock('@/services/analytics/logScreen', () =>
  jest.requireActual('../src/services/analytics/logScreen.android'),
);
jest.mock('expo-router', () => ({
  usePathname: jest.fn(),
  useSegments: jest.fn(),
}));

const goTo = (segments: string[], pathname: string) => {
  (useSegments as jest.Mock).mockReturnValue(segments);
  (usePathname as jest.Mock).mockReturnValue(pathname);
};
const loggedNames = () =>
  (logScreenView as jest.Mock).mock.calls.map(([, params]) => params.screen_name);

test.each([
  [[], null],
  [['(tabs)'], 'chats'],
  [['(tabs)', 'index'], 'chats'],
  [['(tabs)', 'call'], 'call'],
  [['(auth)', 'verify-otp'], 'verify-otp'],
  [['onboarding'], 'onboarding'],
  [['settings', 'privacy'], 'settings/privacy'],
  [['chat', '[id]'], 'chat/[id]'],
  [['chat', '3f2b8c1e-7d44-4a1e-9b0a-1c2d3e4f5a6b'], 'chat/[id]'],
])('%j is named %s', (segments, expected) => {
  expect(screenNameFromSegments(segments)).toBe(expected);
});

test('logs each visible route once, including chat to chat, without IDs', async () => {
  goTo(['(tabs)'], '/');
  const { rerender } = await renderHook(() => useScreenTracking());
  await rerender({});
  expect(loggedNames()).toEqual(['chats']);

  goTo(['chat', '[id]'], '/chat/a');
  await rerender({});
  goTo(['chat', '[id]'], '/chat/b');
  await rerender({});

  expect(loggedNames()).toEqual(['chats', 'chat/[id]', 'chat/[id]']);
  expect(logScreenView).toHaveBeenLastCalledWith('analytics', {
    screen_name: 'chat/[id]',
    screen_class: 'chat/[id]',
  });
});

test('the redirect-only root route is not logged', async () => {
  goTo([], '/');
  await renderHook(() => useScreenTracking());
  expect(logScreenView).not.toHaveBeenCalled();
});

test('a Firebase failure does not reach the app', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  (getAnalytics as jest.Mock).mockImplementationOnce(() => {
    throw new Error('no Firebase app');
  });
  goTo(['onboarding'], '/onboarding');
  await renderHook(() => useScreenTracking());
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
});
