// Tests for the messaging, media and conversation events: attempts, failures,
// retries and confirmations, each counted once however the server's answer
// arrives (HTTP, socket, history, or after a restart) and only for the account
// that sent the message.
// The HTTP client, socket connection, storage, file system and Firebase SDK are
// faked; the real send hook, socket handler, outbox and upload code are used.
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { captureSessionOwner } from '@/core/session/sessionOwner';
import { queryClient } from '@/core/lib/queryClient';
import { useSocketStore } from '@/core/store/useSocketStore';
import { useMessages } from '@/features/chat/api/useMessages';
import { useSendMessage } from '@/features/chat/api/useSendMessage';
import { useChatRoomDelivery } from '@/features/chat/hooks/useChatRoomDelivery';
import { useConversationOpened } from '@/features/chat/hooks/useConversationOpened';
import { useMessageOutboxStore } from '@/features/chat/store/useMessageOutboxStore';
import { startAnalytics } from '@/services/analytics';
import { toApiError } from '@/services/api/apiError';
import { api } from '@/services/api/client';
import { uploadProfileAvatar } from '@/services/media/profileAvatar';
import { uploadMedia } from '@/services/media/uploadMedia';
import { useUploadOperationStore } from '@/services/media/uploadOperationStore';
import {
  clearSent,
  flushAnalytics,
  sentEvents,
  sentParams,
} from '../test-utils/analyticsFake';
import { setAppState } from '../test-utils/appState';
import { signIn, signOut, switchAccount } from '../test-utils/authSession';
import { deferred } from '../test-utils/deferred';
import { clearPersisted } from '../test-utils/mmkvMock';
import {
  createQueryWrapper,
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
jest.mock('@/services/api/client', () => ({
  api: { POST: jest.fn(), GET: jest.fn(), PUT: jest.fn() },
}));
jest.mock('expo-file-system', () => require('../test-utils/fileSystemMock'));
let mockFocused = true;
jest.mock('expo-router', () => ({ useIsFocused: () => mockFocused }));

const mockHandlers: Record<string, (payload: any) => void> = {};
const mockSocket = { connected: true };
jest.mock('socket.io-client', () => ({
  io: jest.fn(() => ({
    get connected() {
      return mockSocket.connected;
    },
    on: (event: string, handler: (payload: any) => void) => {
      mockHandlers[event] = handler;
    },
    emit: jest.fn(),
    disconnect: jest.fn(),
    removeAllListeners: jest.fn(),
  })),
}));

const post = api.POST as unknown as jest.Mock;
const get = api.GET as unknown as jest.Mock;
const put = api.PUT as unknown as jest.Mock;
const fetchMock = jest.fn();
const wrapper = createQueryWrapper(queryClient);

const ROOM = 'c1';
const SEND = '/v1/conversations/{conversationId}/messages';
const PRIVATE_TEXT = 'private text';
const PHOTO = { uri: 'file:///cache/private-name.jpg', mimeType: 'image/jpeg' };

const serverMessage = (id = 'm1') => ({
  id: `server-${id}`,
  conversationId: ROOM,
  clientMessageId: id,
  senderId: 'A',
  kind: 'text',
  text: PRIVATE_TEXT,
  attachments: [],
  createdAt: '2026-11-18T10:00:00.000Z',
});
const ok = (data: unknown) => ({ data, error: undefined });
const httpError = (status: number) => ({
  data: undefined,
  error: { message: 'private server text' },
  response: { status },
});
const history = (...items: object[]) =>
  ok({ items, pageInfo: { nextCursor: null, hasNextPage: false } });

const setupSend = () => renderHook(() => useSendMessage(), { wrapper });
type Send = Awaited<ReturnType<typeof setupSend>>;
/** Start a send and return a promise for when it has settled either way. */
const startSend = (hook: Send, extra = {}) =>
  hook.result.current
    .mutateAsync({
      conversationId: ROOM,
      text: PRIVATE_TEXT,
      clientMessageId: 'm1',
      ...extra,
    })
    .then(
      () => {},
      () => {},
    );
const send = (hook: Send, extra = {}) =>
  act(async () => {
    await startSend(hook, extra);
  });
const socketDeliver = (message: object) =>
  act(() => mockHandlers['message.created']({ message }));
const openHistory = async () => {
  const hook = await renderHook(() => useMessages(ROOM), { wrapper });
  await act(async () => {
    await hook.result.current.refetch();
  });
  return hook;
};

beforeAll(() => {
  deliverQueryUpdatesInsideAct();
  queryClient.setDefaultOptions({
    queries: { retry: false, gcTime: Infinity },
    mutations: { retry: false, gcTime: Infinity },
  });
  startAnalytics();
});

beforeEach(async () => {
  clearPersisted();
  useMessageOutboxStore.setState({ messages: {} });
  useUploadOperationStore.setState({ operations: {} });
  queryClient.clear();
  post.mockReset();
  get.mockReset();
  put.mockReset();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  mockFocused = true;
  mockSocket.connected = true;
  setAppState('active');
  signOut();
  signIn('A');
  await flushAnalytics();
  clearSent();
});

afterEach(async () => {
  // Whatever a test did, nothing private was sent.
  await flushAnalytics();
  expect(JSON.stringify(sentEvents())).not.toMatch(
    /private|server-|"m1"|"c1"|media-1|file:/,
  );
});
afterAll(() => queryClient.clear());

describe('a message sent first time', () => {
  test('is one attempt and one confirmation for its sender', async () => {
    post.mockResolvedValue(ok(serverMessage()));
    await send(await setupSend());
    await flushAnalytics();

    expect(sentEvents()).toEqual([
      {
        userId: 'A',
        name: 'message_send_attempted',
        params: { message_type: 'text', attempt: 'first' },
      },
      {
        userId: 'A',
        name: 'message_send_confirmed',
        params: { message_type: 'text', confirmed_by: 'http', recovery: 'none' },
      },
    ]);
  });

  test.each([
    ['succeeds', () => ok(serverMessage())],
    ['fails', () => httpError(500)],
  ])('is confirmed once, by the socket, when HTTP then %s', async (_how, answer) => {
    const request = deferred<any>();
    post.mockReturnValue(request.promise);
    const hook = await setupSend();
    const sending = startSend(hook);
    await waitFor(() => expect(post).toHaveBeenCalled());

    await socketDeliver(serverMessage());
    await socketDeliver(serverMessage());
    await act(async () => {
      request.resolve(answer());
      await sending;
    });
    get.mockResolvedValue(history(serverMessage()));
    await openHistory();
    await flushAnalytics();

    expect(sentParams('message_send_confirmed')).toEqual([
      { message_type: 'text', confirmed_by: 'socket', recovery: 'none' },
    ]);
    expect(sentEvents('message_send_failed')).toEqual([]);
  });

  test("other people's messages and sends from another device are not counted", async () => {
    await socketDeliver({ ...serverMessage('x'), senderId: 'B' });
    await socketDeliver(serverMessage('sent-on-my-tablet'));
    await flushAnalytics();
    expect(sentEvents()).toEqual([]);
  });
});

describe('failure, retry and recovery', () => {
  test('a failure is reported by category, and a successful retry as recovered', async () => {
    const hook = await setupSend();
    post.mockRejectedValueOnce(new TypeError('Network request failed'));
    await send(hook);
    post.mockResolvedValueOnce(httpError(503));
    await send(hook);
    post.mockResolvedValueOnce(ok(serverMessage()));
    await send(hook);
    await flushAnalytics();

    expect(sentParams('message_send_attempted').map((p) => p.attempt)).toEqual([
      'first',
      'retry',
      'retry',
    ]);
    expect(sentParams('message_send_failed')).toEqual([
      { message_type: 'text', attempt: 'first', failed_stage: 'send', reason: 'network' },
      { message_type: 'text', attempt: 'retry', failed_stage: 'send', reason: 'server_error' },
    ]);
    expect(sentParams('message_send_confirmed')).toEqual([
      { message_type: 'text', confirmed_by: 'http', recovery: 'retry' },
    ]);
  });

  test('a failed message the server turns out to have is a late confirmation', async () => {
    post.mockRejectedValueOnce(new TypeError('Network request failed'));
    await send(await setupSend());
    await socketDeliver(serverMessage());
    await flushAnalytics();
    expect(sentParams('message_send_confirmed')).toEqual([
      { message_type: 'text', confirmed_by: 'socket', recovery: 'late_confirmation' },
    ]);
  });

  test('after a restart, history confirms an interrupted send once', async () => {
    // Saved by the previous process: pending, with no request running here.
    useMessageOutboxStore.getState().save({
      accountId: 'A',
      conversationId: ROOM,
      clientMessageId: 'm1',
      text: PRIVATE_TEXT,
      createdAt: '2026-11-18T10:00:00.000Z',
      status: 'pending',
    });
    get.mockResolvedValue(history(serverMessage()));
    const hook = await openHistory();
    // Loaded history reaches the screen a moment after the request settles.
    await waitFor(() =>
      expect(useMessageOutboxStore.getState().messages).toEqual({}),
    );
    await act(async () => {
      await hook.result.current.refetch();
    });
    await socketDeliver(serverMessage());
    await flushAnalytics();

    expect(sentEvents()).toEqual([
      {
        userId: 'A',
        name: 'message_send_confirmed',
        params: {
          message_type: 'text',
          confirmed_by: 'history',
          recovery: 'late_confirmation',
        },
      },
    ]);
  });

  test('a confirmation that arrives while a retry is being prepared is not counted twice', async () => {
    const hook = await setupSend();
    post.mockRejectedValueOnce(new TypeError('Network request failed'));
    await send(hook);

    const cancelled = deferred<void>();
    const cancel = jest
      .spyOn(queryClient, 'cancelQueries')
      .mockReturnValueOnce(cancelled.promise);
    post.mockResolvedValue(ok(serverMessage()));
    const retrying = startSend(hook);
    await waitFor(() => expect(cancel).toHaveBeenCalled());
    await socketDeliver(serverMessage());
    await act(async () => {
      cancelled.resolve();
      await retrying;
    });
    cancel.mockRestore();
    await flushAnalytics();

    expect(sentEvents('message_send_confirmed')).toHaveLength(1);
    expect(sentEvents('message_send_attempted')).toHaveLength(1);
    expect(useMessageOutboxStore.getState().messages).toEqual({});
  });

  test('tapping Retry twice sends once', async () => {
    get.mockResolvedValue(ok({ items: [] }));
    post.mockRejectedValueOnce(new TypeError('Network request failed'));
    await send(await setupSend());

    const request = deferred<any>();
    post.mockImplementation((path: string) =>
      path === SEND ? request.promise : Promise.resolve(ok({})),
    );
    const sends = () => post.mock.calls.filter(([path]) => path === SEND).length;
    const room = await renderHook(
      () =>
        useChatRoomDelivery({
          conversationId: ROOM,
          latestIncomingMessageId: null,
        }),
      { wrapper },
    );
    const failed = {
      ...serverMessage(),
      id: 'optimistic-m1',
      sendStatus: 'failed',
    } as any;
    const { retryMessage } = room.result.current;
    await act(async () => retryMessage(failed));
    await act(async () => retryMessage(failed));
    await waitFor(() => expect(sends()).toBe(2));
    await act(async () => request.resolve(ok(serverMessage())));
    await flushAnalytics();

    expect(sends()).toBe(2); // the first send, then one retry
    expect(sentParams('message_send_attempted').map((p) => p.attempt)).toEqual([
      'first',
      'retry',
    ]);
  });
});

describe('the sender signs out while a send is running', () => {
  test.each([
    ['B signs in and it succeeds', 'B', () => ok(serverMessage())],
    ['B signs in and it fails', 'B', () => httpError(500)],
    ['A signs in again and it succeeds', 'A', () => ok(serverMessage())],
  ])('%s: the new session gets no outcome', async (_label, next, answer) => {
    const request = deferred<any>();
    post.mockReturnValue(request.promise);
    const sending = startSend(await setupSend());
    await waitFor(() => expect(post).toHaveBeenCalled());

    switchAccount(next);
    await act(async () => {
      request.resolve(answer());
      await sending;
    });
    await flushAnalytics();

    expect(sentEvents().map((e) => [e.userId, e.name])).toEqual([
      ['A', 'message_send_attempted'],
    ]);
  });
});

describe('staged media', () => {
  let completions: any[];
  let sendAnswer: any;
  beforeEach(() => {
    completions = [];
    sendAnswer = ok(serverMessage());
    post.mockImplementation(async (path: string) => {
      if (path === '/v1/media/uploads') {
        return ok({
          media: { id: 'media-1' },
          upload: { url: 'https://upload.test', fields: {} },
        });
      }
      if (path.endsWith('/complete')) {
        return completions.shift() ?? ok({ id: 'media-1', status: 'ready' });
      }
      return sendAnswer;
    });
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      blob: async () => new Blob(['x']),
    }));
  });
  const stages = () => sentParams('media_upload_stage').map((p) => p.stage);
  const sendPhoto = (hook: Send) =>
    send(hook, { text: undefined, media: PHOTO, clientUploadId: 'u1' });

  test('a photo message reports each stage once, then its confirmation', async () => {
    await sendPhoto(await setupSend());
    await flushAnalytics();
    expect(sentParams('media_upload_started')).toEqual([
      { purpose: 'message_attachment', upload: 'new' },
    ]);
    expect(stages()).toEqual(['authorized', 'transferred', 'completed']);
    expect(sentParams('message_send_confirmed')).toEqual([
      { message_type: 'image', confirmed_by: 'http', recovery: 'none' },
    ]);
  });

  test('a failed completion is resumed without repeating finished stages', async () => {
    completions = [httpError(500)];
    const hook = await setupSend();
    await sendPhoto(hook);
    await sendPhoto(hook);
    await flushAnalytics();

    expect(sentParams('media_upload_failed')).toEqual([
      {
        purpose: 'message_attachment',
        failed_stage: 'completed',
        reason: 'server_error',
      },
    ]);
    expect(sentParams('message_send_failed')).toEqual([
      {
        message_type: 'image',
        attempt: 'first',
        failed_stage: 'upload',
        reason: 'server_error',
      },
    ]);
    expect(sentParams('media_upload_started').map((p) => p.upload)).toEqual([
      'new',
      'resumed',
    ]);
    expect(stages()).toEqual(['authorized', 'transferred', 'completed']);
    expect(sentParams('message_send_confirmed')[0].recovery).toBe('retry');
  });

  test('a message rejected after its photo arrived failed at sending, not uploading', async () => {
    sendAnswer = httpError(403);
    await sendPhoto(await setupSend());
    await flushAnalytics();
    expect(sentParams('message_send_failed')).toEqual([
      {
        message_type: 'image',
        attempt: 'first',
        failed_stage: 'send',
        reason: 'not_allowed',
      },
    ]);
    expect(sentEvents('media_upload_failed')).toEqual([]);
  });

  test('authorization repeated after a failed transfer is one stage', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, blob: async () => new Blob(['x']) })
      .mockResolvedValueOnce({ ok: false, status: 503 });
    const options = { owner: captureSessionOwner(), clientUploadId: 'u1' };
    await expect(
      uploadMedia(PHOTO, 'profile_avatar', options),
    ).rejects.toThrow('503');
    await uploadMedia(PHOTO, 'profile_avatar', options);
    await flushAnalytics();
    expect(stages()).toEqual(['authorized', 'transferred', 'completed']);
    expect(sentParams('media_upload_failed')).toEqual([
      {
        purpose: 'profile_avatar',
        failed_stage: 'transferred',
        reason: 'server_error',
      },
    ]);
  });

  test('an unsupported file is a failed selection; nothing was started', async () => {
    await expect(
      uploadMedia({ ...PHOTO, mimeType: 'image/gif' }, 'profile_avatar', {
        owner: captureSessionOwner(),
      }),
    ).rejects.toThrow('Only JPEG');
    await flushAnalytics();
    expect(sentEvents().map((e) => [e.name, e.params])).toEqual([
      [
        'media_upload_failed',
        {
          purpose: 'profile_avatar',
          failed_stage: 'selected',
          reason: 'invalid_file',
        },
      ],
    ]);
  });

  test('an avatar whose assignment fails is assigned later without a new upload', async () => {
    const options = { owner: captureSessionOwner(), clientUploadId: 'u1' };
    put
      .mockResolvedValueOnce(httpError(500))
      .mockResolvedValueOnce(ok({ id: 'A' }));
    await expect(uploadProfileAvatar(PHOTO, options)).rejects.toThrow();
    await uploadProfileAvatar(PHOTO, options);
    await flushAnalytics();

    expect(sentEvents('media_upload_started')).toHaveLength(1);
    expect(sentParams('media_upload_failed')).toEqual([
      {
        purpose: 'profile_avatar',
        failed_stage: 'assigned',
        reason: 'server_error',
      },
    ]);
    expect(stages()).toEqual([
      'authorized',
      'transferred',
      'completed',
      'assigned',
    ]);
  });

  test('closing the screen during an upload is not a failure', async () => {
    const controller = new AbortController();
    const transfer = deferred<any>();
    fetchMock.mockReturnValue(transfer.promise);
    const upload = uploadMedia(PHOTO, 'profile_avatar', {
      owner: captureSessionOwner(),
      signal: controller.signal,
    });
    const outcome = expect(upload).rejects.toThrow();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    controller.abort();
    transfer.resolve({ ok: true });
    await outcome;
    await flushAnalytics();
    expect(sentEvents('media_upload_failed')).toEqual([]);
  });
});

describe('opening a conversation', () => {
  type Props = Parameters<typeof useConversationOpened>[0];
  const loading: Props = {
    roomKey: 'A:c1',
    conversation: undefined,
    error: null,
    isIdValid: true,
  };
  const direct: Props = { ...loading, conversation: { type: 'direct' } as any };
  const failed = (status?: number): Props => ({
    ...loading,
    error: toApiError(undefined, { status }, 'x'),
  });
  const open = (initialProps: Props) =>
    renderHook((props: Props) => useConversationOpened(props), { initialProps });
  const names = () =>
    sentEvents().map((e) => [e.name, ...Object.values(e.params)]);

  test('counts once it has loaded, not again for refetches or a return to the app', async () => {
    const { rerender } = await open(loading);
    await flushAnalytics();
    expect(names()).toEqual([]);

    await rerender(direct);
    await rerender({ ...direct, conversation: { type: 'direct' } as any });
    await rerender({ ...direct, error: failed(500).error });
    setAppState('background');
    setAppState('active');
    await flushAnalytics();
    expect(names()).toEqual([['conversation_opened', 'direct']]);
  });

  test('another room in the same screen is another opening', async () => {
    const { rerender } = await open(direct);
    await rerender({
      ...direct,
      roomKey: 'A:c2',
      conversation: { type: 'group' } as any,
    });
    await flushAnalytics();
    expect(names()).toEqual([
      ['conversation_opened', 'direct'],
      ['conversation_opened', 'group'],
    ]);
  });

  test('a failure counts once, and a successful retry still counts as opened', async () => {
    const { rerender } = await open(failed(404));
    await rerender(loading);
    await rerender(failed(404));
    await rerender(direct);
    await flushAnalytics();
    expect(names()).toEqual([
      ['conversation_open_failed', 'not_found'],
      ['conversation_opened', 'direct'],
    ]);
  });

  test('a malformed link is a failed opening', async () => {
    await open({ ...loading, isIdValid: false });
    await flushAnalytics();
    expect(names()).toEqual([['conversation_open_failed', 'invalid_request']]);
  });

  test('a room that loads out of sight counts when it is seen', async () => {
    mockFocused = false;
    setAppState('background');
    const { rerender } = await open(direct);
    mockFocused = true;
    await rerender({ ...direct });
    await flushAnalytics();
    expect(names()).toEqual([]);

    setAppState('active');
    await flushAnalytics();
    expect(names()).toEqual([['conversation_opened', 'direct']]);
  });
});

test('a socket that is still connecting is not reported as connected', () => {
  act(() => useSocketStore.getState().disconnect());
  mockSocket.connected = false;
  act(() => useSocketStore.getState().connect());
  act(() => useSocketStore.getState().connect());
  expect(useSocketStore.getState()).toMatchObject({
    isConnected: false,
    isConnecting: true,
  });

  mockSocket.connected = true;
  act(() => mockHandlers.connect(undefined));
  expect(useSocketStore.getState()).toMatchObject({
    isConnected: true,
    isConnecting: false,
  });
});
