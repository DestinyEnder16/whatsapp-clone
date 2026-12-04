import { useEffect, useReducer } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

interface ForegroundVisit {
  isForeground: boolean;
  /** Goes up by one each time the app comes back from the background. */
  visit: number;
}

function onAppState(
  current: ForegroundVisit,
  status: AppStateStatus
): ForegroundVisit {
  if (status === 'active' && !current.isForeground) {
    return { isForeground: true, visit: current.visit + 1 };
  }
  if (status === 'background' && current.isForeground) {
    return { ...current, isForeground: false };
  }
  // 'inactive' (a system sheet or the app switcher on iOS) is not leaving.
  return current;
}

/** Whether the app is in the foreground, and which foreground visit this is. */
export function useForegroundVisit(): ForegroundVisit {
  const [state, dispatch] = useReducer(onAppState, undefined, () => ({
    isForeground: AppState.currentState === 'active',
    visit: 0,
  }));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', dispatch);
    // Catch a change that happened between the first render and subscribing.
    dispatch(AppState.currentState);
    return () => subscription.remove();
  }, []);

  return state;
}
