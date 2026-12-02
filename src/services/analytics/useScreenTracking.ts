import { usePathname, useSegments } from 'expo-router';
import { useEffect } from 'react';
import { logScreen } from './logScreen';
import { screenNameFromSegments } from './screenName';

/** Logs a screen view whenever the visible route changes. Use once, at the root. */
export function useScreenTracking(): void {
  const screenName = screenNameFromSegments(useSegments());
  // Only a trigger: moving from one chat to another is a new view of the same
  // screen. The pathname itself is never logged.
  const pathname = usePathname();

  useEffect(() => {
    if (screenName) void logScreen(screenName);
  }, [screenName, pathname]);
}
