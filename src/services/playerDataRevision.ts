import AsyncStorage from '@react-native-async-storage/async-storage';
import { withDeviceStorageLock } from './deviceStorageLock';

const REVISION_KEY = 'strawberry_player_data_revision_v1';
const LOCK_NAME = 'strawberry:player-data-revision-v1';
export const PLAYER_NAME_KEY = 'player_name';
export class InvalidPlayerDataRevisionError extends Error {}

export const observePlayerDataDeletion = (listener: () => void): (() => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === REVISION_KEY || event.key === null
      || (event.key === PLAYER_NAME_KEY && event.newValue === null)) {listener();}
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
};
const withRevisionLock = <T>(operation: () => Promise<T>): Promise<T> => (
  withDeviceStorageLock(LOCK_NAME, operation)
);

const readRevision = async (): Promise<number> => {
  const stored = await AsyncStorage.getItem(REVISION_KEY);
  if (stored === null) {return 0;}
  const revision = Number(stored);
  if (!Number.isSafeInteger(revision) || revision < 1 || String(revision) !== stored) {
    throw new InvalidPlayerDataRevisionError('Invalid player data revision.');
  }
  return revision;
};

export const readPlayerDataRevisionSnapshot = readRevision;

export const getPlayerDataRevision = (): Promise<number> => withRevisionLock(readRevision);

export const saveForPlayerDataRevision = <T>(revision: number, operation: () => Promise<T>): Promise<T | null> => (
  withRevisionLock(async () => await readRevision() === revision ? operation() : null)
);

export const withPlayerDataDeletion = <T>(operation: (invalidate: () => Promise<void>) => Promise<T>): Promise<T> => (
  withRevisionLock(() => operation(async () => {
    let revision: number;
    try {
      revision = await readRevision();
    } catch (error) {
      if (!(error instanceof InvalidPlayerDataRevisionError)) {throw error;}
      const stored = await AsyncStorage.getItem(REVISION_KEY);
      await AsyncStorage.setItem(REVISION_KEY, stored === 'invalid' ? 'invalid-again' : 'invalid');
      return;
    }
    await AsyncStorage.setItem(REVISION_KEY, revision >= Number.MAX_SAFE_INTEGER ? 'invalid' : String(revision + 1));
  }))
);
