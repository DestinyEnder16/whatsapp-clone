// A stand-in for the Firebase Analytics SDK. It records what would be sent, and
// for WHICH user: like the real SDK, an event belongs to whoever was last set
// with setUserId. Use from a test with:
//   jest.mock('@react-native-firebase/analytics', () =>
//     require('../test-utils/analyticsFake').firebaseAnalyticsModule);
//   jest.mock('@/services/analytics/sdk', () =>       // Jest resolves iOS files
//     jest.requireActual('../src/services/analytics/sdk.android'));
import { act } from '@testing-library/react-native';

export interface SentEvent {
  userId: string | null;
  name: string;
  params: Record<string, string>;
}

const sent: SentEvent[] = [];
// Starts as someone else's, as it can on a device that was used before.
let userId: string | null = 'previous-user-of-this-phone';

export const firebaseAnalyticsModule = {
  getAnalytics: jest.fn(() => 'analytics'),
  setAnalyticsCollectionEnabled: jest.fn(async () => {}),
  setDefaultEventParameters: jest.fn(async () => {}),
  setUserId: jest.fn(async (_analytics: unknown, id: string | null) => {
    userId = id;
  }),
  logEvent: jest.fn((_analytics: unknown, name: string, params: any) => {
    sent.push({ userId, name, params });
  }),
  logScreenView: jest.fn(async (_analytics: unknown, params: any) => {
    sent.push({ userId, name: 'screen_view', params });
  }),
};

export const clearSent = () => {
  sent.length = 0;
};
export const currentUserId = () => userId;

/** Events sent so far, optionally only those with this name. */
export const sentEvents = (name?: string) =>
  sent.filter((event) => !name || event.name === name);
export const sentParams = (name: string) =>
  sentEvents(name).map((event) => event.params);
export const sentScreens = () =>
  sentParams('screen_view').map((params) => params.screen_name);

/** Let the analytics queue empty. */
export const flushAnalytics = () =>
  act(async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  });
