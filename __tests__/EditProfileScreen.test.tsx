// Tests for restoring an unfinished profile-photo change in Edit Profile.
// F7: a photo upload that succeeded but whose avatar assignment failed leaves a
// durable record. Reopening Edit Profile used to start from nothing, so Save said
// "Profile Updated" without ever assigning the photo, and the record sat unused.
// Now the screen restores the account's unfinished photo and Save finishes ONLY
// the unfinished step: the same media ID is assigned and the file is not sent
// again. This is checked after the screen is closed and reopened, and after the
// whole app is relaunched (fresh modules reading the saved records).
// The API client, native storage, file system, router, toast and the photo
// picker are faked; the real screen, auth store, upload code and stores are used.
import {
  fake as secureStore,
  resetSecureStoreFake,
} from '../test-utils/secureStoreFake';
import { apiCalls, onApi, resetFakeApi } from '../test-utils/fakeApi';

jest.mock('expo-secure-store', () =>
  require('../test-utils/secureStoreFake').secureStoreModule,
);
jest.mock('react-native-mmkv', () =>
  require('../test-utils/secureStoreFake').mmkvModule,
);
jest.mock('@/services/api/client', () => require('../test-utils/fakeApi').apiModule);
jest.mock('@/services/notifications', () => ({
  registerForPushNotificationsAsync: jest.fn(() => Promise.resolve()),
  unregisterPushDeviceAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/services/api/authSession', () => ({
  ...jest.requireActual('@/services/api/authSession'),
  revokeAuthSession: jest.fn(() => Promise.resolve()),
}));
jest.mock('expo-file-system', () => require('../test-utils/fileSystemMock'));
jest.mock('@/shared/utils/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
jest.mock('expo-router', () => ({
  router: {
    back: jest.fn(),
    push: jest.fn(),
    replace: jest.fn(),
    canGoBack: jest.fn(() => true),
  },
}));
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);
// The real picker needs the photo library; this one just hands back a photo.
jest.mock('@/shared/components/PhotoPickerModal', () => {
  const { Pressable, Text, View } = require('react-native');
  const photo = (name: string) => ({
    uri: `file:///cache/${name}`,
    mimeType: 'image/jpeg',
    fileName: name,
    fileSize: 1234,
  });
  return {
    PhotoPickerModal: ({ visible, onSelectPhoto }: any) =>
      visible ? (
        <View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pick first test photo"
            onPress={() => onSelectPhoto(photo('first.jpg'))}
          >
            <Text>first</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pick second test photo"
            onPress={() => onSelectPhoto(photo('second.jpg'))}
          >
            <Text>second</Text>
          </Pressable>
        </View>
      ) : null,
  };
});

const USER = {
  id: 'A',
  phoneNumber: '+2348012345678',
  displayName: 'Ada',
  avatarUrl: null,
  profileComplete: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const fetchMock = jest.fn();
// jest.resetModules() (used to relaunch the app) clears any mock function that
// is a global, which would wipe the record of earlier network calls. A plain
// function that forwards to the mock keeps that record.
const installFakeNetwork = () => {
  global.fetch = ((...args: unknown[]) =>
    (fetchMock as (...a: unknown[]) => unknown)(...args)) as unknown as typeof fetch;
};
const transfers = () =>
  fetchMock.mock.calls.filter(([url]) => url === 'https://upload.test');
const authorizations = () => apiCalls('POST', '/v1/media/uploads');
const completions = () =>
  apiCalls('POST', '/v1/media/uploads/{mediaId}/complete');
const assignments = () => apiCalls('PUT', '/v1/me/avatar');

/**
 * React Native Testing Library registers Jest hooks when it is first imported,
 * which Jest forbids inside a test. A relaunch needs a fresh copy of it (it must
 * share React with the freshly loaded screen), so it is imported with those
 * hooks switched off, and cleaned up by hand (see `launched`).
 */
function requireTestingLibrary() {
  const g = globalThis as any;
  const hooks = { beforeAll: g.beforeAll, afterAll: g.afterAll, afterEach: g.afterEach };
  g.beforeAll = g.afterAll = g.afterEach = undefined;
  try {
    return require('@testing-library/react-native');
  } finally {
    Object.assign(g, hooks);
  }
}

const launched: { cleanup: () => void }[] = [];
afterEach(() => {
  while (launched.length) launched.pop()!.cleanup();
});

/**
 * Start the app: fresh copies of every module (as after closing and reopening
 * it), reading whatever the previous run saved to the simulated disk.
 */
async function launchApp() {
  jest.resetModules();
  const rntl = requireTestingLibrary();
  launched.push(rntl);
  const query = require('../test-utils/reactQuery');
  query.deliverQueryUpdatesInsideAct();
  const { useAuthStore } = require('@/core/store/useAuthStore');
  const { EditProfileScreen } = require('@/features/settings/screens/EditProfileScreen');
  const uploads = require('@/services/media/uploadOperationStore');
  const { toast } = require('@/shared/utils/toast');
  const { router } = require('expo-router');

  // Loading Expo's modules again installs Expo's own fetch, so the fake network
  // is put back after the app's modules are loaded.
  installFakeNetwork();
  rntl.act(() => {
    useAuthStore.getState().setAuth('access-A', 'refresh-A', USER);
  });
  const open = () => {
    const Wrapper = query.createQueryWrapper(query.createTestQueryClient());
    return rntl.render(<EditProfileScreen />, { wrapper: Wrapper });
  };
  return {
    open,
    useAuthStore,
    uploads,
    toast,
    router,
    fireEvent: rntl.fireEvent,
    waitFor: rntl.waitFor,
    /** Let the screen's own background loading (the profile) finish. */
    settle: () =>
      rntl.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }),
    // `screen` is replaced on every render, so it is read when used.
    get screen() {
      return rntl.screen;
    },
  };
}

type App = Awaited<ReturnType<typeof launchApp>>;

const choosePhoto = (app: App, which: 'first' | 'second' = 'first') => {
  app.fireEvent.press(
    app.screen.getByRole('button', { name: 'Change profile photo' }),
  );
  app.fireEvent.press(
    app.screen.getByRole('button', { name: `Pick ${which} test photo` }),
  );
};
const save = (app: App) =>
  app.fireEvent.press(app.screen.getByRole('button', { name: 'Save' }));

beforeEach(() => {
  resetSecureStoreFake();
  resetFakeApi();
  fetchMock.mockReset();
  installFakeNetwork();
  fetchMock.mockImplementation(async (url: string) =>
    url === 'https://upload.test'
      ? { ok: true, status: 200 }
      : { ok: true, blob: async () => new Blob(['x']) },
  );

  let mediaNumber = 0;
  let assignAttempts = 0;
  onApi('GET', '/v1/me', () => ({ data: USER, error: undefined }));
  onApi('PATCH', '/v1/me', ({ body }: any) => ({
    data: { ...USER, displayName: body.displayName },
    error: undefined,
  }));
  onApi('POST', '/v1/media/uploads', () => ({
    data: {
      media: { id: `media-${++mediaNumber}` },
      upload: { url: 'https://upload.test', fields: { s: '1' } },
    },
    error: undefined,
  }));
  onApi('POST', '/v1/media/uploads/{mediaId}/complete', ({ params }: any) => ({
    data: { id: params.path.mediaId, status: 'ready' },
    error: undefined,
  }));
  // The first assignment fails; later ones work.
  onApi('PUT', '/v1/me/avatar', ({ body }: any) =>
    ++assignAttempts === 1
      ? { data: undefined, error: { message: 'Avatar service down' } }
      : {
          data: { ...USER, avatarUrl: `https://cdn.test/${body.mediaId}.jpg` },
          error: undefined,
        },
  );
});

/** Choose a photo and save, so that the upload succeeds but assignment fails. */
async function failAnAvatarAssignment(app: App) {
  app.open();
  choosePhoto(app);
  save(app);
  await app.waitFor(() =>
    expect(app.toast.error).toHaveBeenCalledWith(
      'Profile Update Failed',
      'Avatar service down',
    ),
  );
  expect(authorizations()).toHaveLength(1);
  expect(transfers()).toHaveLength(1);
  expect(completions()).toHaveLength(1);
  expect(assignments()).toHaveLength(1);
}

describe('reopening Edit Profile after a failed photo assignment', () => {
  test('restores the unfinished photo, and Save assigns the SAME media without sending the file again', async () => {
    const app = await launchApp();
    await failAnAvatarAssignment(app);

    // Close the screen and open it again.
    app.screen.unmount();
    app.toast.error.mockClear();
    app.open();
    await app.settle();

    // The unfinished change is visible, with a clear way to finish it.
    expect(
      app.screen.getByText(/last profile photo change did not finish/i),
    ).toBeOnTheScreen();

    save(app);
    await app.waitFor(() =>
      expect(app.toast.success).toHaveBeenCalledWith(
        'Profile Updated',
        'Your profile was saved successfully!',
      ),
    );

    // Only the unfinished step ran: no new authorization, transfer or completion.
    expect(authorizations()).toHaveLength(1);
    expect(transfers()).toHaveLength(1);
    expect(completions()).toHaveLength(1);
    expect(assignments()).toHaveLength(2);
    expect(assignments().map((c) => c.init.body.mediaId)).toEqual([
      'media-1',
      'media-1',
    ]);
    expect(app.useAuthStore.getState().user.avatarUrl).toBe(
      'https://cdn.test/media-1.jpg',
    );
    // Finished: nothing is left to restore, and the screen goes back.
    expect(app.uploads.findPendingUpload('A', 'profile_avatar')).toBeUndefined();
    expect(app.router.back).toHaveBeenCalled();
  });

  test('does not claim success when the photo still cannot be assigned', async () => {
    const app = await launchApp();
    await failAnAvatarAssignment(app);
    onApi('PUT', '/v1/me/avatar', () => ({
      data: undefined,
      error: { message: 'Still down' },
    }));
    app.screen.unmount();
    app.toast.error.mockClear();
    app.open();
    await app.settle();

    save(app);
    await app.waitFor(() =>
      expect(app.toast.error).toHaveBeenCalledWith('Profile Update Failed', 'Still down'),
    );

    expect(app.toast.success).not.toHaveBeenCalled();
    // The unfinished change is kept for the next try.
    expect(app.uploads.findPendingUpload('A', 'profile_avatar')).toMatchObject({
      stage: 'completed',
      mediaId: 'media-1',
    });
    expect(transfers()).toHaveLength(1);
  });
});

describe('relaunching the whole app after a failed photo assignment', () => {
  test('a fresh launch (new stores reading the saved records) still finishes the same upload', async () => {
    const first = await launchApp();
    await failAnAvatarAssignment(first);
    first.screen.unmount();

    // The app is closed. A new launch has new stores that only know what was
    // saved to disk.
    const second = await launchApp();
    expect(second.uploads.findPendingUpload('A', 'profile_avatar')).toMatchObject({
      accountId: 'A',
      stage: 'completed',
      mediaId: 'media-1',
    });
    second.open();
    expect(
      second.screen.getByText(/last profile photo change did not finish/i),
    ).toBeOnTheScreen();
    save(second);
    await second.waitFor(() =>
      expect(second.toast.success).toHaveBeenCalledWith(
        'Profile Updated',
        'Your profile was saved successfully!',
      ),
    );
    expect(authorizations()).toHaveLength(1);
    expect(transfers()).toHaveLength(1);
    expect(assignments().map((c) => c.init.body.mediaId)).toEqual([
      'media-1',
      'media-1',
    ]);
  });
});

describe('when there is nothing unfinished', () => {
  test('shows no notice, and Save changes the name only', async () => {
    const app = await launchApp();
    app.open();
    await app.settle();

    expect(app.screen.queryByText(/did not finish/i)).toBeNull();
    save(app);
    await app.waitFor(() => expect(app.toast.success).toHaveBeenCalled());

    expect(authorizations()).toHaveLength(0);
    expect(assignments()).toHaveLength(0);
  });

  test("another account's unfinished photo is not restored", async () => {
    const app = await launchApp();
    app.uploads.useUploadOperationStore.getState().save({
      accountId: 'B',
      clientUploadId: 'upload-of-b',
      purpose: 'profile_avatar',
      media: { uri: 'file:///documents/pending-uploads/b.jpg' },
      stage: 'completed',
      mediaId: 'media-of-b',
      createdAt: new Date().toISOString(),
    });
    app.open();
    await app.settle();

    expect(app.screen.queryByText(/did not finish/i)).toBeNull();
    save(app);
    await app.waitFor(() => expect(app.toast.success).toHaveBeenCalled());

    expect(assignments()).toHaveLength(0);
  });
});

describe('choosing a different photo instead', () => {
  test('replaces the unfinished one: it is forgotten and the new photo is uploaded', async () => {
    const app = await launchApp();
    await failAnAvatarAssignment(app);
    app.screen.unmount();
    app.open();
    await app.settle();

    choosePhoto(app, 'second');
    expect(app.screen.queryByText(/did not finish/i)).toBeNull();
    expect(app.uploads.findPendingUpload('A', 'profile_avatar')).toBeUndefined();

    save(app);
    await app.waitFor(() =>
      expect(app.toast.success).toHaveBeenCalledWith(
        'Profile Updated',
        'Your profile was saved successfully!',
      ),
    );

    // A genuinely new upload, assigned under its own media ID.
    expect(authorizations()).toHaveLength(2);
    expect(transfers()).toHaveLength(2);
    expect(assignments().map((c) => c.init.body.mediaId)).toEqual([
      'media-1',
      'media-2',
    ]);
  });
});

test('the saved records live in storage, not only in memory', async () => {
  const app = await launchApp();
  await failAnAvatarAssignment(app);

  const saved = JSON.parse(secureStore.legacy.get('media-upload-operations')!);
  expect(Object.values(saved.state.operations)).toMatchObject([
    { accountId: 'A', stage: 'completed', mediaId: 'media-1' },
  ]);
});
