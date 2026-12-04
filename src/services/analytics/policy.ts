// Which builds send Analytics, and how their data is told apart.
export type AppEnvironment = 'development' | 'preview' | 'production';

export interface AnalyticsPolicy {
  /** Attached to every event as `app_env`. */
  environment: AppEnvironment;
  collectionEnabled: boolean;
}

/**
 * Development bundles are always labelled `development`, and send nothing
 * unless EXPO_PUBLIC_ANALYTICS_IN_DEV=true (used to check events in DebugView).
 * Release builds take their label from EXPO_PUBLIC_APP_ENV, set in eas.json.
 */
export function getAnalyticsPolicy(): AnalyticsPolicy {
  const configured = process.env.EXPO_PUBLIC_APP_ENV;
  const environment: AppEnvironment =
    __DEV__ || configured === 'development'
      ? 'development'
      : configured === 'preview'
        ? 'preview'
        : 'production';

  return {
    environment,
    collectionEnabled:
      environment !== 'development' ||
      process.env.EXPO_PUBLIC_ANALYTICS_IN_DEV === 'true',
  };
}
