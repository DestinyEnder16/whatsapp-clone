// Tests for the sign-in and onboarding events, through the real screens and
// buttons: what is logged, for whom, and that no phone number, code, name or
// server message is ever included. The HTTP client, router, storage and
// Firebase SDK are faked.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { useAuthStore } from '@/core/store/useAuthStore';
import { OtpScreen } from '@/features/auth/screens/OtpScreen';
import { PhoneScreen } from '@/features/auth/screens/PhoneScreen';
import { ProfileSetupScreen } from '@/features/auth/screens/ProfileSetupScreen';
import { OnboardingScreen } from '@/features/onboarding/screens/OnboardingScreen';
import { UploadPhotoScreen } from '@/features/photo-upload/screens/UploadPhotoScreen';
import { SettingsScreen } from '@/features/settings/screens/SettingsScreen';
import { startAnalytics } from '@/services/analytics';
import { clearSent, flushAnalytics, sentEvents } from '../test-utils/analyticsFake';
import { signIn, signOut, testUser } from '../test-utils/authSession';
import { apiCalls, onApi, resetFakeApi } from '../test-utils/fakeApi';
import {
  createTestQueryClient,
  deliverQueryUpdatesInsideAct,
} from '../test-utils/reactQuery';

jest.mock('@react-native-firebase/analytics', () =>
  require('../test-utils/analyticsFake').firebaseAnalyticsModule,
);
jest.mock('@/services/analytics/sdk', () =>
  jest.requireActual('../src/services/analytics/sdk.android'),
);
jest.mock('@/core/storage/mmkv', () => require('../test-utils/mmkvMock'));
jest.mock('@/services/notifications', () =>
  require('../test-utils/authSession').notificationsMock(),
);
jest.mock('@/services/api/authSession', () =>
  require('../test-utils/authSession').authSessionMock(),
);
jest.mock('@/services/api/client', () => require('../test-utils/fakeApi').apiModule);
jest.mock('expo-file-system', () => require('../test-utils/fileSystemMock'));
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/shared/components/PhotoPickerModal', () => ({
  PhotoPickerModal: () => null,
}));
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: Object.assign(() => null, { show: jest.fn() }),
}));
jest.mock('react-native-otp-entry', () => {
  const { TextInput } = require('react-native');
  return {
    OtpInput: ({ onTextChange }: any) => (
      <TextInput testID="otp" onChangeText={onTextChange} />
    ),
  };
});
jest.mock('expo-router', () => {
  const mockRouter = {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => true,
  };
  return {
    router: mockRouter,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({
      challengeId: 'challenge-private',
      phoneNumberMasked: '+234***5678',
      time: '0',
      codeLength: '4',
    }),
  };
});

let client: QueryClient;
const show = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
const press = async (name: string) => {
  await act(async () => {
    fireEvent.press(screen.getByText(name));
  });
};
const type = async (element: any, text: string) => {
  await act(async () => {
    fireEvent.changeText(element, text);
  });
};
const ok = (data: unknown) => ({ data, error: undefined });
const httpError = (status: number) => ({
  data: undefined,
  error: { message: 'private server text +2348012345678' },
  response: { status },
});
const events = () => sentEvents().map((e) => [e.userId, e.name, e.params]);
const expectEvents = (expected: unknown[]) =>
  waitFor(() => expect(events()).toEqual(expected));

beforeAll(() => {
  deliverQueryUpdatesInsideAct();
  startAnalytics();
});
beforeEach(async () => {
  client = createTestQueryClient();
  resetFakeApi();
  signOut();
  await flushAnalytics();
  clearSent();
});
afterEach(async () => {
  await flushAnalytics();
  expect(JSON.stringify(sentEvents())).not.toMatch(/private|\+234|1234|Ada/);
  client.clear();
});

test('Get Started starts onboarding', async () => {
  await show(<OnboardingScreen />);
  await press('Get Started');
  await expectEvents([[null, 'onboarding_started', {}]]);
});

test.each([
  [
    'sent',
    () =>
      ok({
        challengeId: 'c',
        phoneNumberMasked: 'x',
        resendInSeconds: 1,
        codeLength: 4,
      }),
    'otp_requested',
    { request: 'first' },
  ],
  [
    'refused',
    () => httpError(429),
    'otp_request_failed',
    { request: 'first', reason: 'rate_limited' },
  ],
])('requesting a code that is %s', async (_label, answer, name, params) => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  onApi('POST', '/v1/auth/otp/request', answer);
  await show(<PhoneScreen />);
  await type(screen.getByPlaceholderText('e.g. +234...'), '+2348012345678');
  await press('Continue');
  await expectEvents([[null, name, params]]);
});

test('asking for another code is a resend', async () => {
  onApi('POST', '/v1/auth/otp/resend', () =>
    ok({ challengeId: 'c', resendInSeconds: 30, codeLength: 4 }),
  );
  await show(<OtpScreen />);
  await press('Resend Code');
  await expectEvents([[null, 'otp_requested', { request: 'resend' }]]);
});

test('a wrong code fails for nobody; the right one is a login for the account', async () => {
  onApi('POST', '/v1/auth/otp/verify', () => httpError(401));
  await show(<OtpScreen />);
  await type(screen.getByTestId('otp'), '1234');
  await press('Next');
  const failure = [null, 'otp_verify_failed', { reason: 'not_allowed' }];
  await expectEvents([failure]);

  onApi('POST', '/v1/auth/otp/verify', () =>
    ok({ accessToken: 'a', refreshToken: 'r', user: testUser('A') }),
  );
  await waitFor(() => expect(screen.getByText('Next')).toBeOnTheScreen());
  await press('Next');
  await expectEvents([
    failure,
    ['A', 'login', { method: 'phone_otp', profile: 'complete' }],
  ]);
});

test('saving the first name is one sign-up, even if it is saved again', async () => {
  signIn('A');
  act(() =>
    useAuthStore.setState({
      user: { ...testUser('A'), profileComplete: false },
    }),
  );
  onApi('PATCH', '/v1/me', () => ok({ ...testUser('A'), displayName: 'Ada' }));
  await show(<ProfileSetupScreen />);
  await type(screen.getByPlaceholderText('Name'), 'Ada');
  await press('Next');
  await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByText('Next')).toBeOnTheScreen());
  await press('Next');
  await waitFor(() => expect(router.push).toHaveBeenCalledTimes(2));
  await flushAnalytics();

  expect(apiCalls('PATCH', '/v1/me')).toHaveLength(2);
  expect(events()).toEqual([['A', 'sign_up', { method: 'phone_otp' }]]);
});

test('skipping the photo completes onboarding and opens the chats', async () => {
  signIn('A');
  await show(<UploadPhotoScreen />);
  await press('Skip for now');
  await expectEvents([['A', 'onboarding_completed', { photo: 'skipped' }]]);
  expect(router.replace).toHaveBeenCalledWith('/(tabs)');
});

test('logging out belongs to the account that left', async () => {
  signIn('A');
  onApi('GET', '/v1/me', () => ok(testUser('A')));
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _text, buttons) => {
    buttons?.find((button) => button.text === 'Log Out')?.onPress?.();
  });
  await show(<SettingsScreen />);
  await press('Logout');
  await expectEvents([['A', 'logout', {}]]);
  expect(useAuthStore.getState().isAuthenticated).toBe(false);
});
