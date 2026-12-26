import playerIdentityStorage from './playerIdentityStorage';
import { hasUnownedPlayerData } from './playerLinkedStorage';

const PLAYER_TOKEN_KEY = 'player_private_token_v1';
const PLAYER_TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export class InvalidPlayerIdentityError extends Error {}

const createPlayerToken = async (): Promise<string> => {
  const nativeRandomUuid = globalThis.crypto?.randomUUID?.();
  if (nativeRandomUuid) {
    return nativeRandomUuid;
  }

  const Crypto = await import('expo-crypto');
  return Crypto.randomUUID();
};

export const getStoredPlayerToken = async (): Promise<string | null> => {
  const stored = await playerIdentityStorage.getItem(PLAYER_TOKEN_KEY);
  if (stored === null) {return null;}
  if (!PLAYER_TOKEN_PATTERN.test(stored)) {throw new InvalidPlayerIdentityError('The stored player identity is invalid.');}
  return stored;
};

let identityTail: Promise<unknown> = Promise.resolve();
const serializeIdentity = <T>(operation: () => Promise<T>): Promise<T> => {
  const result = identityTail.then(async (): Promise<T> => {
    const locks = globalThis.navigator?.locks;
    return locks ? await locks.request('strawberry:player-identity-v1', operation) : operation();
  });
  identityTail = result.catch(() => undefined);
  return result;
};

export const updateForPlayerToken = (
  token: string,
  operation: () => Promise<void>,
): Promise<boolean> => serializeIdentity(async () => {
  if (await getStoredPlayerToken() !== token) {return false;}
  await operation();
  return true;
});

export const getPlayerToken = (): Promise<string> => serializeIdentity(async () => {
  const stored = await getStoredPlayerToken();
  if (stored) {
    return stored;
  }

  if (await hasUnownedPlayerData()) {throw new InvalidPlayerIdentityError('The player identity is missing.');}

  const token = await createPlayerToken();
  await playerIdentityStorage.setItem(PLAYER_TOKEN_KEY, token);
  return token;
});

export const clearPlayerIdentity = (beforeClear?: () => Promise<void>): Promise<void> => (
  serializeIdentity(async () => {
    await beforeClear?.();
    await playerIdentityStorage.removeItem(PLAYER_TOKEN_KEY);
  })
);
