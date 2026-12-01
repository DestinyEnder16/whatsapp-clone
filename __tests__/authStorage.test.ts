// Tests for the ordered saved-sign-in storage (src/core/storage/authStorage.ts).
// F11: native SecureStore calls are asynchronous, so an OLDER write could finish
// after a NEWER one and put the wrong sign-in on disk (memory says B, the next
// launch restores A and A's refresh token). Checking the session after a native
// write cannot fix that - the older value has already landed. The adapter must
// not START a later operation until earlier ones have finished.
// A fake native layer holds calls open and finishes them in an adversarial
// order; the real adapter is used.
import { createAuthStorage } from '@/core/storage/authStorage';
import { deferred } from '../test-utils/deferred';

const KEY = 'auth-storage';

/** A native layer whose writes/removals finish only when the test says so. */
function heldBackend(initial: { disk?: string; legacy?: string } = {}) {
  const disk = new Map<string, string>();
  const legacy = new Map<string, string>();
  if (initial.disk !== undefined) disk.set(KEY, initial.disk);
  if (initial.legacy !== undefined) legacy.set(KEY, initial.legacy);
  const log: string[] = [];
  const held: { label: string; finish: () => void; fail: () => void }[] = [];

  const hold = (label: string, apply: () => void) => {
    log.push(label);
    return new Promise<void>((resolve, reject) => {
      held.push({
        label,
        finish: () => {
          apply();
          resolve();
        },
        fail: () => reject(new Error(`${label} failed`)),
      });
    });
  };

  return {
    disk,
    legacy,
    log,
    held,
    backend: {
      read: async (key: string) => {
        log.push('read');
        return disk.get(key) ?? null;
      },
      write: (key: string, value: string) =>
        hold(`write ${value}`, () => disk.set(key, value)),
      remove: (key: string) => hold('remove', () => disk.delete(key)),
      readLegacy: (key: string) => legacy.get(key),
      removeLegacy: (key: string) => {
        legacy.delete(key);
      },
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('operations on the saved sign-in run one at a time, in order', () => {
  test('a later write does not start until the earlier one has finished', async () => {
    const native = heldBackend();
    const storage = createAuthStorage(native.backend);

    void storage.setItem(KEY, 'A');
    void storage.setItem(KEY, 'B');
    await flush();

    // Only A's write has been handed to the native layer.
    expect(native.log).toEqual(['read', 'write A']);

    native.held.shift()!.finish();
    await flush();
    expect(native.log).toEqual(['read', 'write A', 'write B']);

    native.held.shift()!.finish();
    await flush();
    expect(native.disk.get(KEY)).toBe('B');
  });

  test('A -> sign out -> B: B is on disk at the end, however slowly A is saved', async () => {
    const native = heldBackend();
    const storage = createAuthStorage(native.backend);

    void storage.setItem(KEY, 'A'); // A signs in
    void storage.removeItem(KEY); // A signs out
    void storage.setItem(KEY, 'B'); // B signs in
    await flush();

    // Finish whatever is outstanding, newest first (the order that breaks an
    // unordered adapter). Only one call is ever outstanding, so it is moot.
    while (native.held.length > 0) {
      native.held.pop()!.finish();
      await flush();
    }

    expect(native.log).toEqual(['read', 'write A', 'remove', 'write B']);
    expect(native.disk.get(KEY)).toBe('B');
  });

  test('a read waits for the writes requested before it', async () => {
    const native = heldBackend();
    const storage = createAuthStorage(native.backend);

    void storage.setItem(KEY, 'B');
    const read = storage.getItem(KEY);
    let value: string | null | undefined;
    void Promise.resolve(read).then((v) => (value = v));
    await flush();

    expect(value).toBeUndefined(); // still waiting; not the stale disk value

    native.held.shift()!.finish();
    await flush();
    expect(value).toBe('B');
  });

  test('a failed write does not block the operations behind it', async () => {
    const native = heldBackend();
    const storage = createAuthStorage(native.backend);

    const failed = storage.setItem(KEY, 'A');
    const failure = failed instanceof Promise ? failed.catch((e) => e) : null;
    void storage.setItem(KEY, 'B');
    await flush();

    native.held.shift()!.fail();
    await flush();
    expect(await failure).toBeInstanceOf(Error);

    native.held.shift()!.finish();
    await flush();
    expect(native.disk.get(KEY)).toBe('B');
  });
});

describe('moving the old unencrypted copy into SecureStore', () => {
  test('copies the old value across, then removes the old copy', async () => {
    const native = heldBackend({ legacy: 'OLD' });
    const storage = createAuthStorage(native.backend);

    const read = storage.getItem(KEY);
    await flush();
    native.held.shift()!.finish(); // the migration's secure write
    await flush();

    expect(await read).toBe('OLD');
    expect(native.disk.get(KEY)).toBe('OLD');
    expect(native.legacy.has(KEY)).toBe(false);
  });

  test('keeps the secure value and drops the old copy when both exist', async () => {
    const native = heldBackend({ disk: 'SECURE', legacy: 'OLD' });
    const storage = createAuthStorage(native.backend);

    expect(await storage.getItem(KEY)).toBe('SECURE');
    expect(native.legacy.has(KEY)).toBe(false);
  });

  test('a failed migration is retried, not remembered as a permanent failure', async () => {
    const native = heldBackend({ legacy: 'OLD' });
    const storage = createAuthStorage(native.backend);

    const first = storage.getItem(KEY);
    const firstResult = Promise.resolve(first).catch((e) => e);
    await flush();
    native.held.shift()!.fail(); // the secure write during migration fails
    expect(await firstResult).toBeInstanceOf(Error);
    // The old copy must still be there: nothing was lost.
    expect(native.legacy.get(KEY)).toBe('OLD');

    const second = storage.getItem(KEY);
    await flush();
    native.held.shift()!.finish(); // retried, and this time it works

    expect(await second).toBe('OLD');
    expect(native.legacy.has(KEY)).toBe(false);
  });

  test('does not touch the secure value for a read failure it cannot explain', async () => {
    const boom = deferred<string | null>();
    const writes: string[] = [];
    const storage = createAuthStorage({
      read: () => boom.promise,
      write: async (_k, v) => {
        writes.push(v);
      },
      remove: async () => {},
      readLegacy: () => undefined,
      removeLegacy: () => {},
    });

    const read = Promise.resolve(storage.getItem(KEY)).catch((e) => e);
    boom.reject(new Error('keychain unavailable'));

    expect(await read).toBeInstanceOf(Error);
    expect(writes).toEqual([]);
  });
});
