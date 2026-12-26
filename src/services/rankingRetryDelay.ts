import AsyncStorage from '@react-native-async-storage/async-storage';
import { withDeviceStorageLock } from './deviceStorageLock';
import { RankingsApiError } from './rankingsApiClient';

const STORAGE_KEY = 'strawberry_pending_retry_after_v1';
const LOCK_NAME = 'strawberry:pending-retry-after';
let memoryDeadline = 0;

const parseDeadline = (stored: string | null): number | null => {
  if (stored === null) {return null;}
  const value = Number(stored);
  return Number.isSafeInteger(value) && value > 0 && String(value) === stored ? value : null;
};

export const deferPendingSyncFor = async (error: unknown): Promise<void> => {
  if (!(error instanceof RankingsApiError) || error.retryAfterMs === undefined
    || !Number.isFinite(error.retryAfterMs) || error.retryAfterMs <= 0) {return;}
  const deadline = Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(Date.now() + error.retryAfterMs));
  memoryDeadline = Math.max(memoryDeadline, deadline);
  try {
    await withDeviceStorageLock(LOCK_NAME, async () => {
      const previous = parseDeadline(await AsyncStorage.getItem(STORAGE_KEY)) ?? 0;
      await AsyncStorage.setItem(STORAGE_KEY, String(Math.max(previous, deadline)));
    });
  } catch (storageError) {console.warn('Retry delay could not be shared with other tabs.', storageError);}
};

export const isPendingSyncDeferred = async (): Promise<boolean> => {
  if (Date.now() < memoryDeadline) {return true;}
  try {
    return await withDeviceStorageLock(LOCK_NAME, async () => {
      const stored = await AsyncStorage.getItem(STORAGE_KEY);
      const deadline = parseDeadline(stored);
      if (deadline === null) {return false;}
      if (Date.now() < deadline) {memoryDeadline = Math.max(memoryDeadline, deadline); return true;}
      await AsyncStorage.removeItem(STORAGE_KEY);
      return false;
    });
  } catch {return Date.now() < memoryDeadline;}
};

export const clearPendingSyncDelay = async (): Promise<void> => {
  await withDeviceStorageLock(LOCK_NAME, () => AsyncStorage.removeItem(STORAGE_KEY));
  memoryDeadline = 0;
};
