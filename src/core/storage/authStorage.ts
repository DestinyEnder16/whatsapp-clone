// src/core/storage/authStorage.ts
//
// Ordered access to the persisted sign-in (tokens + user).
//
// Native SecureStore calls are asynchronous. If two of them for the same key
// are in flight together, nothing guarantees the order they finish in, so an
// OLDER value (for example A's tokens) can land on disk after a NEWER one (B's,
// or a rotated refresh token). Memory would then say one thing and the next
// launch would restore another.
//
// This adapter runs every operation on the key - the one-time migration, reads,
// writes and removals - strictly one after another, in the order they were
// requested:
//   * a write or removal never starts until every earlier one has finished;
//   * a read waits for every earlier write/removal, so it never returns a value
//     that is about to be replaced;
//   * a failed operation does not block the ones behind it.
// Checking the session AFTER a native write cannot fix this: by then the older
// value has already overwritten the newer one.
import type { StateStorage } from 'zustand/middleware';

/** The native pieces the adapter orders. Injected so they can be tested. */
export interface AuthStorageBackend {
  /** Read the secure value (null when nothing is saved). */
  read: (key: string) => Promise<string | null>;
  write: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
  /** The old, unencrypted copy that earlier app versions kept. */
  readLegacy: (key: string) => string | undefined;
  removeLegacy: (key: string) => void;
}

export function createAuthStorage(backend: AuthStorageBackend): StateStorage {
  // The end of the chain of operations requested so far.
  let tail: Promise<unknown> = Promise.resolve();
  // Set only after a migration has fully succeeded, so a transient failure is
  // retried by the next operation instead of being remembered forever.
  let migrated = false;

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    // Run after the previous operation whether it succeeded or failed.
    const result = tail.then(task, task);
    tail = result.catch(() => undefined);
    return result;
  }

  async function ensureMigrated(key: string) {
    if (migrated) return;
    const secureValue = await backend.read(key);
    if (secureValue === null) {
      const legacyValue = backend.readLegacy(key);
      if (legacyValue !== undefined) {
        await backend.write(key, legacyValue);
      }
    }
    backend.removeLegacy(key);
    migrated = true;
  }

  return {
    getItem: (name) =>
      enqueue(async () => {
        await ensureMigrated(name);
        return backend.read(name);
      }),
    setItem: (name, value) =>
      enqueue(async () => {
        await ensureMigrated(name);
        await backend.write(name, value);
      }),
    removeItem: (name) =>
      enqueue(async () => {
        await ensureMigrated(name);
        await backend.remove(name);
      }),
  };
}
