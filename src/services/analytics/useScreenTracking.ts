import { usePathname, useSegments } from 'expo-router';
import { useEffect, useRef } from 'react';
import { trackScreenView } from './analytics';
import { screenNameFromSegments } from './screenName';
import { useForegroundVisit } from './useForegroundVisit';

/**
 * Logs one screen view per visit to a screen the user can actually see. Use
 * once, at the root.
 *
 * A visit starts when a route is focused, `canShowRoute` is true (it is not
 * about to be redirected away from) and the app is in the foreground. It ends
 * when the route changes or the app goes to the background, so coming back to
 * the same chat is a new visit while re-renders are not.
 */
export function useScreenTracking(canShowRoute = true): void {
  const screenName = screenNameFromSegments(useSegments());
  // Only tells visits apart (one chat to another); it is never logged.
  const pathname = usePathname();
  const { isForeground, visit } = useForegroundVisit();
  const loggedVisit = useRef<string | null>(null);

  useEffect(() => {
    if (!screenName || !canShowRoute || !isForeground) return;
    const currentVisit = `${visit}:${screenName}:${pathname}`;
    if (loggedVisit.current === currentVisit) return;
    loggedVisit.current = currentVisit;
    trackScreenView(screenName);
  }, [screenName, pathname, canShowRoute, isForeground, visit]);
}
