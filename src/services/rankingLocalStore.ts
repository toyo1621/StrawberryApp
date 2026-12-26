import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  API_GAME_TYPES,
  type ApiGameType,
} from '../gameConfig';
import { getLeaderboardEntries } from '../domain/rankings';
import type { RankingEntry } from '../types';
import { IslandRegion } from '../types';
import { parseScopedRankingEntries, parseUniqueScopedRankingEntries } from './rankingModels';
import { settleStorageOperations, withDeviceStorageLock } from './deviceStorageLock';

export const LOCAL_HISTORY_LIMIT = 200;
const LOCAL_CACHE_LIMIT = 200;
const PLAYER_HISTORY_KEY_PREFIX = 'strawberry_player_history_v2';

const BASE_STORAGE_KEYS: Record<ApiGameType, string> = {
  strawberry_rush: 'strawberry_game_rankings',
  island_rush: 'island_game_rankings',
  flag_rush: 'flag_game_rankings',
  color_rush: 'color_game_rankings',
};

const getLegacyStorageKey = (
  gameType: ApiGameType,
  islandRegion: IslandRegion = IslandRegion.ALL,
): string => {
  if (gameType === 'island_rush' && islandRegion !== IslandRegion.ALL) {
    return `${BASE_STORAGE_KEYS.island_rush}_${islandRegion}`;
  }
  return BASE_STORAGE_KEYS[gameType];
};

const getStorageKey = (gameType: ApiGameType, islandRegion: IslandRegion = IslandRegion.ALL): string => (
  `public_v3_${getLegacyStorageKey(gameType, islandRegion)}`
);

const getPlayerHistoryStorageKey = (gameType: ApiGameType): string => (
  `${PLAYER_HISTORY_KEY_PREFIX}_${gameType}`
);

const publicKeys = API_GAME_TYPES.flatMap((gameType) => (
  gameType === 'island_rush' ? Object.values(IslandRegion) : [IslandRegion.ALL]
).map((region) => getStorageKey(gameType, region)));
const ALL_STORAGE_KEYS = [
  ...publicKeys,
  ...publicKeys.map((key) => key.slice('public_v3_'.length)),
  ...API_GAME_TYPES.map(getPlayerHistoryStorageKey),
];

export const clearPublicRankingSnapshots = async (): Promise<void> => {
  await settleStorageOperations(publicKeys.map((key) => withStorageWriteLock(key, () => AsyncStorage.removeItem(key))));
};

const withStorageWriteLock = <T>(key: string, operation: () => Promise<T>): Promise<T> => (
  withDeviceStorageLock(`strawberry:ranking-storage:${key}`, operation)
);

export class InvalidPlayerHistoryError extends Error {
  constructor() {super('Invalid local player history.');}
}

const parseLegacyOwnedRankings = (stored: string | null, gameType: ApiGameType): RankingEntry[] => {
  if (stored === null) {return [];}
  let parsed: unknown;
  try {parsed = JSON.parse(stored);} catch {throw new InvalidPlayerHistoryError();}
  if (!Array.isArray(parsed)) {throw new InvalidPlayerHistoryError();}
  const owned: unknown[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {throw new InvalidPlayerHistoryError();}
    const marker = (item as { isCurrentPlayer?: unknown }).isCurrentPlayer;
    if (marker !== undefined && typeof marker !== 'boolean') {throw new InvalidPlayerHistoryError();}
    if (marker === true) {owned.push(item);}
  }
  try {return parseScopedRankingEntries(owned, gameType);} catch {throw new InvalidPlayerHistoryError();}
};

const writeRankings = async (key: string, rankings: RankingEntry[]): Promise<void> => {
  await AsyncStorage.setItem(key, JSON.stringify(rankings));
};

export const mergeHistoryById = (
  current: RankingEntry[],
  incoming: RankingEntry[],
): RankingEntry[] => {
  const byId = new Map(current.map((entry) => [entry.id, entry]));
  incoming.forEach((entry) => byId.set(entry.id, entry));
  return [...byId.values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
};

const mergeStoredHistory = (current: RankingEntry[], incoming: RankingEntry[], isNewScore: boolean): RankingEntry[] => {
  const existing = new Map(current.map((entry) => [entry.id, entry]));
  const updates = new Map(incoming.map((entry) => [entry.id, entry]));
  for (const [id, entry] of updates) {if (existing.has(id)) {existing.set(id, entry);}}
  const retained = [...existing.values()].filter((entry) => !isNewScore || !updates.has(entry.id));
  const additions = [...updates.values()].filter((entry) => isNewScore || !existing.has(entry.id));
  const limit = existing.size > LOCAL_HISTORY_LIMIT
    ? existing.size + (isNewScore ? additions.length : 0) : LOCAL_HISTORY_LIMIT;
  return (isNewScore ? [...additions, ...retained] : [...retained, ...additions]).slice(0, limit);
};

export const loadLocalRankingsForGame = async (
  gameType: ApiGameType,
  islandRegion: IslandRegion = IslandRegion.ALL,
): Promise<RankingEntry[]> => {
  const stored = await AsyncStorage.getItem(getStorageKey(gameType, islandRegion));
  if (!stored) {return [];}
  try {return parseUniqueScopedRankingEntries(JSON.parse(stored) as unknown, gameType, islandRegion);} catch {return [];}
};

const loadStoredPlayerHistory = async (
  gameType: ApiGameType,
): Promise<RankingEntry[]> => {
  const history = await AsyncStorage.getItem(getPlayerHistoryStorageKey(gameType));
  if (history !== null) {
    let parsed: unknown;
    try {parsed = JSON.parse(history);} catch {throw new InvalidPlayerHistoryError();}
    if (!Array.isArray(parsed)) {throw new InvalidPlayerHistoryError();}
    let validEntries: RankingEntry[];
    try {validEntries = parseScopedRankingEntries(parsed, gameType);} catch {throw new InvalidPlayerHistoryError();}
    if (new Set(validEntries.map(({ id }) => id)).size !== validEntries.length) {throw new InvalidPlayerHistoryError();}
    return validEntries;
  }
  // Old snapshots mixed private and public scores; only known owned rows are safe to recover.
  const regions = gameType === 'island_rush' ? Object.values(IslandRegion) : [IslandRegion.ALL];
  const legacy = await Promise.all(regions.map(async (region) => (
    parseLegacyOwnedRankings(await AsyncStorage.getItem(getLegacyStorageKey(gameType, region)), gameType)
  )));
  const recovered = legacy.flat();
  const byId = new Map<string, RankingEntry>();
  for (const entry of recovered) {
    const previous = byId.get(entry.id);
    if (previous && (previous.playerName !== entry.playerName || previous.score !== entry.score
      || previous.gameType !== entry.gameType || previous.islandRegion !== entry.islandRegion
      || previous.createdAt !== entry.createdAt)) {throw new InvalidPlayerHistoryError();}
    byId.set(entry.id, entry);
  }
  return mergeHistoryById([], [...byId.values()]);
};

export const loadLocalPlayerHistory = async (gameType: ApiGameType): Promise<RankingEntry[]> => (
  mergeHistoryById([], await loadStoredPlayerHistory(gameType))
);

export const mergeIntoLocalPlayerHistory = async (
  gameType: ApiGameType,
  incoming: RankingEntry[],
  source: 'new-score' | 'remote' = 'remote',
): Promise<boolean> => {
  const key = getPlayerHistoryStorageKey(gameType);
  return withStorageWriteLock(key, async () => {
    const current = await loadStoredPlayerHistory(gameType);
    const merged = mergeStoredHistory(current, incoming, source === 'new-score');
    await writeRankings(key, merged);
    const retainedIds = new Set(merged.map(({ id }) => id));
    return incoming.every(({ id }) => retainedIds.has(id));
  });
};

export const replaceLocalLeaderboardSnapshot = async (
  gameType: ApiGameType,
  islandRegion: IslandRegion,
  incoming: RankingEntry[],
): Promise<void> => {
  const key = getStorageKey(gameType, islandRegion);
  await withStorageWriteLock(key, async () => {
    const snapshot = getLeaderboardEntries(incoming, LOCAL_CACHE_LIMIT);
    await writeRankings(key, snapshot);
  });
};

export const clearLocalRankingData = async (): Promise<void> => {
  await settleStorageOperations(ALL_STORAGE_KEYS.map((key) => withStorageWriteLock(key, () => AsyncStorage.removeItem(key))));
};
