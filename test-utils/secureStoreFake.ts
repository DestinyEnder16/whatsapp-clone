// A controllable stand-in for the native SecureStore (and MMKV), used to test
// how saved sign-in data is written when native calls finish LATE or FAIL.
//
// Real native calls are asynchronous: one issued earlier can finish after one
// issued later. This fake lets a test hold native writes open, release them in
// any order, and make a chosen read fail, so those orderings can be reproduced
// on purpose.
//
// Use from a test with:
//   jest.mock('expo-secure-store', () => require('../test-utils/secureStoreFake').secureStoreModule);
//   jest.mock('react-native-mmkv', () => require('../test-utils/secureStoreFake').mmkvModule);
//
// The state lives on globalThis so a second copy of the app modules loaded with
// jest.isolateModules (a "fresh launch") sees the same simulated disk.
type NativeOp = {
  kind: 'read' | 'write' | 'remove';
  key: string;
  value?: string;
  /** Finish this native call now (the value lands on "disk" at this moment). */
  release: () => void;
  /** Make this native call fail. */
  fail: (error?: Error) => void;
};

interface FakeState {
  /** What is currently on the simulated secure disk. */
  disk: Map<string, string>;
  /** The old unencrypted MMKV copy. */
  legacy: Map<string, string>;
  /** When true, writes/removals wait in `pending` until released. */
  holdWrites: boolean;
  /** Native calls that were started but have not finished. */
  pending: NativeOp[];
  /** Every native call that was started, in order. */
  calls: { kind: 'read' | 'write' | 'remove'; key: string; value?: string }[];
  /** Which reads fail (1-based position among all reads), once each. */
  failReadNumbers: number[];
  readCount: number;
}

const root = globalThis as unknown as { __secureStoreFake?: FakeState };
export const fake: FakeState = (root.__secureStoreFake ??= {
  disk: new Map(),
  legacy: new Map(),
  holdWrites: false,
  pending: [],
  calls: [],
  failReadNumbers: [],
  readCount: 0,
});

export function resetSecureStoreFake() {
  fake.disk.clear();
  fake.legacy.clear();
  fake.holdWrites = false;
  fake.pending.length = 0;
  fake.calls.length = 0;
  fake.failReadNumbers = [];
  fake.readCount = 0;
}

function start<T>(
  kind: NativeOp['kind'],
  key: string,
  value: string | undefined,
  apply: () => T,
): Promise<T> {
  fake.calls.push({ kind, key, value });
  return new Promise<T>((resolve, reject) => {
    const finish = () => {
      try {
        resolve(apply());
      } catch (error) {
        reject(error);
      }
    };
    if (kind !== 'read' && fake.holdWrites) {
      fake.pending.push({
        kind,
        key,
        value,
        release: finish,
        fail: (error) => reject(error ?? new Error(`native ${kind} failed`)),
      });
      return;
    }
    finish();
  });
}

export const secureStoreModule = {
  AFTER_FIRST_UNLOCK: 'after-first-unlock',
  getItemAsync: (key: string) => {
    fake.readCount += 1;
    if (fake.failReadNumbers.includes(fake.readCount)) {
      fake.calls.push({ kind: 'read', key });
      return Promise.reject(new Error('transient keychain read failure'));
    }
    return start('read', key, undefined, () => fake.disk.get(key) ?? null);
  },
  setItemAsync: (key: string, value: string) =>
    start('write', key, value, () => {
      fake.disk.set(key, value);
    }),
  deleteItemAsync: (key: string) =>
    start('remove', key, undefined, () => {
      fake.disk.delete(key);
    }),
};

export const mmkvModule = {
  createMMKV: () => ({
    getString: (key: string) => fake.legacy.get(key),
    set: (key: string, value: string) => {
      fake.legacy.set(key, value);
    },
    remove: (key: string) => {
      fake.legacy.delete(key);
    },
  }),
};

/** Let queued promise callbacks and timers run. */
export async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  // setImmediate (not setTimeout) so this keeps working while a test uses fake
  // timers; those tests leave setImmediate unfaked.
  await new Promise((resolve) =>
    typeof setImmediate === 'function' ? setImmediate(resolve) : setTimeout(resolve, 0),
  );
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/**
 * Finish held native calls the adversarial way: the most recently started one
 * first. Where the adapter issues only one call at a time this is the same as
 * any other order; where it issues several at once the older value lands last.
 */
export async function releaseAllNewestFirst() {
  await settle();
  while (fake.pending.length > 0) {
    fake.pending.pop()!.release();
    await settle();
  }
}

export const savedAuth = (id: string) =>
  JSON.stringify({
    state: {
      accessToken: `access-${id}`,
      refreshToken: `refresh-${id}`,
      user: { id, phoneNumber: '+2348012345678', profileComplete: true },
      isAuthenticated: true,
    },
    version: 0,
  });

/** The sign-in currently saved on the simulated disk, if any. */
export function savedUserId(): string | undefined {
  const raw = fake.disk.get('auth-storage');
  return raw === undefined ? undefined : JSON.parse(raw).state.user?.id;
}
