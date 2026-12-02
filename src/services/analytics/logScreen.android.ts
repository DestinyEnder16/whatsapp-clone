import { getAnalytics, logScreenView } from '@react-native-firebase/analytics';

/** Analytics must never break the app, so failures are only warned about. */
export async function logScreen(screenName: string): Promise<void> {
  try {
    // https://rnfirebase.io/analytics/screen-tracking
    await logScreenView(getAnalytics(), {
      screen_name: screenName,
      // Without this every screen is reported as the one native activity.
      screen_class: screenName,
    });
  } catch (error) {
    if (__DEV__) console.warn('Could not log screen view:', error);
  }
}
