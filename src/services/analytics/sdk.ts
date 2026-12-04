// The Analytics SDK boundary. Firebase is set up for Android only, so this
// default (iOS, web) does nothing; see sdk.android.ts for the real one.
import type { AnalyticsPolicy } from './policy';

export interface AnalyticsSdk {
  configure(policy: AnalyticsPolicy): Promise<void>;
  setUserId(accountId: string | null): Promise<void>;
  logEvent(name: string, properties: Record<string, string>): Promise<void>;
  logScreenView(screenName: string): Promise<void>;
}

export const sdk: AnalyticsSdk = {
  configure: async () => {},
  setUserId: async () => {},
  logEvent: async () => {},
  logScreenView: async () => {},
};
