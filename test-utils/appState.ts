// Moves the app between the foreground and background in a test.
import { act } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

const listeners = new Set<(status: AppStateStatus) => void>();

(AppState as any).addEventListener = (
  _type: string,
  listener: (status: AppStateStatus) => void,
) => {
  listeners.add(listener);
  return { remove: () => listeners.delete(listener) };
};
(AppState as any).currentState = 'active';

export function setAppState(status: AppStateStatus) {
  (AppState as any).currentState = status;
  act(() => listeners.forEach((listener) => listener(status)));
}
