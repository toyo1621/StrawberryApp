import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiRequest, hasRankingsApi } from './rankingsApiClient';
import { getPlayerToken, getStoredPlayerToken, InvalidPlayerIdentityError, updateForPlayerToken } from './playerIdentityService';
import { readPlayerDataRevisionSnapshot, saveForPlayerDataRevision } from './playerDataRevision';
import { clearPublicRankingSnapshots } from './rankingLocalStore';
import { PLAYER_BLOCKS_KEY } from './playerLinkedStorage';

export const REPORT_REASONS = [
  { value: 'offensive', label: '攻撃的・差別的・性的な名前' },
  { value: 'personal_information', label: '個人情報が含まれている' },
  { value: 'impersonation', label: 'なりすまし' },
  { value: 'other', label: 'その他の規約違反' },
] as const;
export type ReportReason = typeof REPORT_REASONS[number]['value'];
export type PlayerBlock = { id: string; rankingId: string; playerName: string; createdAt: string };
export class PlayerDataChangedError extends Error {}
export class ModerationPersistenceError extends Error {}
const listeners = new Set<() => void>();
let moderationRevision = 0;
let moderationCacheUncertain = false;
export const getModerationRevision = (): number => moderationRevision;
export const isModerationCacheUncertain = (): boolean => moderationCacheUncertain;
const notifyListeners = () => {listeners.forEach((listener) => listener());};
const onBrowserStorage = (event: StorageEvent) => {
  if (event.key === PLAYER_BLOCKS_KEY || event.key === null) {moderationRevision += 1; notifyListeners();}
};

export const parsePlayerBlocks = (value: unknown): PlayerBlock[] => {
  if (!Array.isArray(value) || value.length > 200) {throw new Error('Invalid block list.');}
  const blocks = value.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') {throw new Error('Invalid block entry.');}
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.id)
      || typeof item.rankingId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(item.rankingId)
      || typeof item.playerName !== 'string' || [...item.playerName].length > 12
      || typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) {
      throw new Error('Invalid block entry.');
    }
    return { id: item.id, rankingId: item.rankingId, playerName: item.playerName, createdAt: item.createdAt };
  });
  if (new Set(blocks.map(({ id }) => id)).size !== blocks.length) {throw new Error('Invalid block list.');}
  return blocks;
};

export const loadPlayerBlocks = async (): Promise<PlayerBlock[]> => {
  const stored = await AsyncStorage.getItem(PLAYER_BLOCKS_KEY);
  return stored ? parsePlayerBlocks(JSON.parse(stored) as unknown) : [];
};

export const subscribeModerationChanges = (listener: () => void): (() => void) => {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', onBrowserStorage);
  }
  return () => {
    if (!listeners.delete(listener)) {return;}
    if (listeners.size === 0 && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', onBrowserStorage);
    }
  };
};

const persistBlocks = async (blocks: PlayerBlock[]): Promise<PlayerBlock[]> => {
  moderationRevision += 1;
  try {
    await clearPublicRankingSnapshots();
    await AsyncStorage.setItem(PLAYER_BLOCKS_KEY, JSON.stringify(blocks));
    moderationCacheUncertain = false;
  } catch (error) {
    moderationCacheUncertain = true;
    throw error;
  } finally {notifyListeners();}
  return blocks;
};

const credentials = (token: string) => ({ authorization: `Bearer ${token}` });
const requestBlockChange = async (token: string, method: 'POST' | 'DELETE', body: object): Promise<PlayerBlock[]> => {
  try {
    return await apiRequest('/players/me/blocks', parsePlayerBlocks, {
      method, headers: credentials(token), body: JSON.stringify(body),
    });
  } catch (error) {
    if (hasRankingsApi()) {
      moderationCacheUncertain = true;
      moderationRevision += 1;
      notifyListeners();
    }
    throw error;
  }
};
const saveOwnedBlocks = async (token: string, blocks: PlayerBlock[], expectedStored?: string | null): Promise<PlayerBlock[] | null> => {
  let result = blocks;
  try {
    const saved = await updateForPlayerToken(token, async () => {
      if (expectedStored !== undefined && await AsyncStorage.getItem(PLAYER_BLOCKS_KEY) !== expectedStored) {
        result = await loadPlayerBlocks();
        return;
      }
      const previous = await loadPlayerBlocks().catch(() => null);
      if (JSON.stringify(previous) !== JSON.stringify(blocks)) {await persistBlocks(blocks);}
      else if (moderationCacheUncertain) {moderationCacheUncertain = false; moderationRevision += 1; notifyListeners();}
    });
    return saved ? result : null;
  } catch {
    if (!moderationCacheUncertain) {moderationCacheUncertain = true; moderationRevision += 1; notifyListeners();}
    throw new ModerationPersistenceError('Server block state could not be saved on this device.');
  }
};

const withCurrentPlayerData = async <T>(operation: () => Promise<T>): Promise<T> => {
  const revision = await readPlayerDataRevisionSnapshot();
  const result = await saveForPlayerDataRevision(revision, async () => ({ value: await operation() }));
  if (!result) {throw new PlayerDataChangedError('Player data was deleted before the operation started.');}
  return result.value;
};

export const refreshPlayerBlocks = async (): Promise<PlayerBlock[]> => {
  const token = await getStoredPlayerToken();
  if (!token) {
    const blocks = await loadPlayerBlocks();
    if (blocks.length > 0) {throw new InvalidPlayerIdentityError('The player identity is missing.');}
    return blocks;
  }
  if (!hasRankingsApi()) {throw new Error('Rankings API URL is not configured.');}
  const expectedStored = await AsyncStorage.getItem(PLAYER_BLOCKS_KEY);
  const blocks = await apiRequest('/players/me/blocks', parsePlayerBlocks, { headers: credentials(token) });
  return await saveOwnedBlocks(token, blocks, expectedStored) ?? [];
};

export const blockRankingPlayer = (rankingId: string): Promise<PlayerBlock[]> => withCurrentPlayerData(async () => {
  const token = await getPlayerToken();
  const blocks = await requestBlockChange(token, 'POST', { rankingId });
  const saved = await saveOwnedBlocks(token, blocks);
  if (!saved) {throw new PlayerDataChangedError('Player identity changed during the operation.');}
  return saved;
});

export const unblockRankingPlayer = (blockId: string): Promise<PlayerBlock[]> => withCurrentPlayerData(async () => {
  const token = await getStoredPlayerToken();
  if (!token) {throw new InvalidPlayerIdentityError('The player identity is missing.');}
  const blocks = await requestBlockChange(token, 'DELETE', { blockId });
  const saved = await saveOwnedBlocks(token, blocks);
  if (!saved) {throw new PlayerDataChangedError('Player identity changed during the operation.');}
  return saved;
});

export const reportRankingName = (rankingId: string, reason: ReportReason): Promise<void> => withCurrentPlayerData(async () => {
  await apiRequest('/ranking-reports', (body: unknown) => {
    if (!body || typeof body !== 'object' || (body as { status?: unknown }).status !== 'received') {
      throw new Error('Invalid report receipt.');
    }
  }, { method: 'POST', headers: credentials(await getPlayerToken()), body: JSON.stringify({ rankingId, reason }) });
});

export const clearLocalModerationData = async (): Promise<void> => {
  await AsyncStorage.removeItem(PLAYER_BLOCKS_KEY);
  moderationCacheUncertain = false;
  moderationRevision += 1;
  notifyListeners();
};
