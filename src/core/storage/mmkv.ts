// src/core/storage/mmkv.ts
import * as SecureStore from 'expo-secure-store';
import { createMMKV } from 'react-native-mmkv';
import type { StateStorage } from 'zustand/middleware';
import { createAuthStorage } from './authStorage';

/**
 * Shared MMKV instance for high-performance, synchronous, JSI-backed storage.
 */
export const storage = createMMKV();

const SECURE_OPTIONS = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
} as const;

/**
 * The saved sign-in lives in SecureStore. Every operation on it goes through
 * one ordered queue (see authStorage.ts) so an older write can never land on
 * disk after a newer one, and the one-time migration from the old MMKV copy is
 * retried if it fails instead of failing forever.
 */
export const secureAuthStorage: StateStorage = createAuthStorage({
  read: (key) => SecureStore.getItemAsync(key),
  write: (key, value) => SecureStore.setItemAsync(key, value, SECURE_OPTIONS),
  remove: (key) => SecureStore.deleteItemAsync(key),
  readLegacy: (key) => storage.getString(key),
  removeLegacy: (key) => storage.remove(key),
});

export const mmkvStorage: StateStorage = {
  setItem: (name, value) => storage.set(name, value),
  getItem: (name) => storage.getString(name) ?? null,
  removeItem: (name) => storage.remove(name),
};
