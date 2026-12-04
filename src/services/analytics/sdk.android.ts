// Thin adapter over React Native Firebase. It knows nothing about the app's
// events, accounts or routes. https://rnfirebase.io/analytics/usage
import {
  getAnalytics,
  logEvent,
  logScreenView,
  setAnalyticsCollectionEnabled,
  setDefaultEventParameters,
  setUserId,
} from '@react-native-firebase/analytics';
import type { AnalyticsSdk } from './sdk';

export const sdk: AnalyticsSdk = {
  async configure({ collectionEnabled, environment }) {
    const analytics = getAnalytics();
    // Label first, so events Firebase logs by itself are labelled as well.
    await setDefaultEventParameters(analytics, { app_env: environment });
    await setAnalyticsCollectionEnabled(analytics, collectionEnabled);
  },

  async setUserId(accountId) {
    await setUserId(getAnalytics(), accountId);
  },

  async logEvent(name, properties) {
    // Widened: the SDK types each recommended event name separately.
    const log = logEvent as (
      analytics: ReturnType<typeof getAnalytics>,
      name: string,
      properties: Record<string, string>
    ) => void;
    log(getAnalytics(), name, properties);
  },

  async logScreenView(screenName) {
    await logScreenView(getAnalytics(), {
      screen_name: screenName,
      // Without this every screen is reported as the one native activity.
      screen_class: screenName,
    });
  },
};
