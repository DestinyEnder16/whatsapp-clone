// Sends events on behalf of the right account, in order.
//
// Every call remembers who was signed in when it was made and goes through one
// queue. Before an event is sent the SDK's user ID is made to match that
// account; if it cannot be, the event is dropped rather than credited to
// someone else. Nothing here ever throws into the app.
import {
  isSessionOwnerCurrent,
  type SessionOwner,
} from '@/core/session/sessionOwner';
import { useAuthStore } from '@/core/store/useAuthStore';
import type { AnalyticsEventName, AnalyticsEvents } from './events';
import { getAnalyticsPolicy } from './policy';
import { sdk } from './sdk';

let queue: Promise<void> = Promise.resolve();
let configured = false;
/** The user ID the SDK is known to have; undefined when not known. */
let appliedAccountId: string | null | undefined;

function enqueue(send?: () => Promise<void>): void {
  const accountId = useAuthStore.getState().user?.id ?? null;

  queue = queue.then(async () => {
    try {
      const policy = getAnalyticsPolicy();
      if (!configured) {
        await sdk.configure(policy);
        configured = true;
      }
      if (!policy.collectionEnabled) return;

      if (appliedAccountId !== accountId) {
        appliedAccountId = undefined;
        await sdk.setUserId(accountId);
        appliedAccountId = accountId;
      }
      await send?.();
    } catch (error) {
      if (__DEV__) console.warn('Analytics call failed:', error);
    }
  });
}

/**
 * Log an event for the signed-in account (or for nobody, when signed out).
 *
 * Pass the `owner` captured when the work started if the event is about work
 * that was awaited: it is dropped when that session has since ended.
 */
export function trackEvent<Name extends AnalyticsEventName>(
  name: Name,
  properties: AnalyticsEvents[Name],
  owner?: SessionOwner
): void {
  if (owner && !isSessionOwnerCurrent(owner)) return;
  enqueue(() => sdk.logEvent(name, properties));
}

export function trackScreenView(screenName: string): void {
  enqueue(() => sdk.logScreenView(screenName));
}

let stopFollowingAccount: (() => void) | undefined;

/**
 * Keep the SDK's user ID equal to the signed-in account, including clearing it
 * at logout so events Firebase logs by itself are not credited to the account
 * that left. Waits for saved auth to be restored. Safe to call again.
 */
export function startAnalytics(): void {
  if (stopFollowingAccount) return;
  stopFollowingAccount = useAuthStore.subscribe((state, previous) => {
    if (!state.hasHydrated) return;
    if (!previous.hasHydrated || state.user?.id !== previous.user?.id) {
      enqueue();
    }
  });
  if (useAuthStore.getState().hasHydrated) enqueue();
}
