import {
  API_GAME_TYPES,
  type ApiGameType,
} from '../gameConfig';
import type {
  RankingEntry,
} from '../types';
import { IslandRegion } from '../types';
import { RankingsApiError } from './rankingsApiClient';

export interface ScoreMetadata {
  durationMs: number;
  islandRegion?: IslandRegion;
  gameSession?: RankingGameSession | null;
}

export type RankingGameSession = {
  id: string;
  gameType: ApiGameType;
  islandRegion: IslandRegion;
  startedAt: string;
  expiresAt: string;
};

export type ScoreSaveResult = { entry: RankingEntry } & (
  | { publication: 'published'; localHistorySaved: boolean }
  | { publication: 'pending'; localHistorySaved: boolean }
  | { publication: 'local'; reason: 'no-session' | 'posting-disabled' | 'posting-disabled-after-send' | 'rejected' | 'queue-unavailable' | 'queue-unavailable-after-send' | 'queue-full' }
);

export type RankingFetchResult = {
  entries: RankingEntry[];
  source: 'remote' | 'cache' | 'local';
  stale: boolean;
};

export type PlayerHistoryResult = {
  entries: RankingEntry[];
  source: 'remote' | 'local' | 'unavailable' | 'invalid-identity' | 'storage-unavailable';
};

export type SyncResult = {
  synced: number;
  pending: number;
  discarded: number;
  blocked?: true;
};

export type PendingScore = {
  submissionId: string;
  playerName: string;
  score: number;
  gameType: ApiGameType;
  islandRegion: IslandRegion;
  durationMs: number;
  createdAt: string;
  gameSessionId?: string;
  gameSessionExpiresAt?: string;
};

export const pendingScoreToEntry = (pending: PendingScore): RankingEntry => ({
  id: pending.submissionId,
  playerName: pending.playerName,
  score: pending.score,
  gameType: pending.gameType,
  islandRegion: pending.islandRegion,
  createdAt: pending.createdAt,
  isCurrentPlayer: true,
});

const ISLAND_REGION_SET = new Set<string>(Object.values(IslandRegion));
const GAME_SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isApiGameType = (value: unknown): value is ApiGameType => (
  typeof value === 'string' && API_GAME_TYPES.includes(value as ApiGameType)
);

export const isValidGameRegion = (gameType: ApiGameType, region: unknown): region is IslandRegion => (
  typeof region === 'string' && ISLAND_REGION_SET.has(region)
    && (gameType === 'island_rush' || region === IslandRegion.ALL)
);

export const normalizeIslandRegion = (
  gameType: ApiGameType,
  value: unknown,
): IslandRegion => {
  if (gameType === 'island_rush'
    && typeof value === 'string'
    && ISLAND_REGION_SET.has(value)) {
    return value as IslandRegion;
  }
  return IslandRegion.ALL;
};

const toRankingEntry = (value: unknown): RankingEntry | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const entry = value as Partial<RankingEntry>;
  if (!(typeof entry.id === 'string' && entry.id.trim().length > 0
    && typeof entry.playerName === 'string'
    && typeof entry.score === 'number' && Number.isSafeInteger(entry.score) && entry.score >= 0
    && isApiGameType(entry.gameType)
    && typeof entry.createdAt === 'string'
    && Number.isFinite(Date.parse(entry.createdAt))
    && (entry.publicRank === undefined || (Number.isSafeInteger(entry.publicRank) && entry.publicRank > 0))
    && (entry.isCurrentPlayer === undefined || typeof entry.isCurrentPlayer === 'boolean'))) {
    return null;
  }

  return {
    id: entry.id,
    playerName: entry.playerName,
    score: entry.score as number,
    gameType: entry.gameType,
    islandRegion: normalizeIslandRegion(entry.gameType, entry.islandRegion),
    createdAt: entry.createdAt,
    ...(entry.isCurrentPlayer === true ? { isCurrentPlayer: true } : {}),
    ...(entry.publicRank !== undefined ? { publicRank: entry.publicRank } : {}),
  };
};

export const parseRankingEntries = (value: unknown): RankingEntry[] => {
  if (!Array.isArray(value)) {
    throw new RankingsApiError('The rankings API returned an invalid response.');
  }
  const entries = value.map(toRankingEntry);
  if (entries.some((entry) => entry === null)) {
    throw new RankingsApiError('The rankings API returned an invalid response.');
  }
  return entries as RankingEntry[];
};

export const parseScopedRankingEntries = (value: unknown, gameType: ApiGameType, region?: IslandRegion): RankingEntry[] => {
  const entries = parseRankingEntries(value);
  const rawEntries = value as { islandRegion?: unknown }[];
  if (entries.some((entry, index) => entry.gameType !== gameType
    || (rawEntries[index].islandRegion !== undefined && !isValidGameRegion(gameType, rawEntries[index].islandRegion))
    || (region !== undefined && entry.islandRegion !== region))) {
    throw new RankingsApiError('The rankings API returned entries from a different scope.');
  }
  return entries;
};

export const parseUniqueScopedRankingEntries = (value: unknown, gameType: ApiGameType, region?: IslandRegion): RankingEntry[] => {
  const entries = parseScopedRankingEntries(value, gameType, region);
  if (new Set(entries.map(({ id }) => id)).size !== entries.length) {
    throw new RankingsApiError('The rankings API returned duplicate record IDs.');
  }
  return entries;
};

export const parseRankingEntry = (value: unknown): RankingEntry => {
  const entry = toRankingEntry(value);
  if (!entry) {
    throw new RankingsApiError('The rankings API returned an invalid response.');
  }
  return entry;
};

export const parseGameSession = (value: unknown): RankingGameSession => {
  if (!value || typeof value !== 'object') {
    throw new RankingsApiError('The rankings API returned an invalid game session.');
  }
  const session = value as Partial<RankingGameSession>;
  if (!(typeof session.id === 'string' && GAME_SESSION_ID_PATTERN.test(session.id)
    && isApiGameType(session.gameType)
    && isValidGameRegion(session.gameType, session.islandRegion)
    && typeof session.startedAt === 'string'
    && Number.isFinite(Date.parse(session.startedAt))
    && typeof session.expiresAt === 'string'
    && Number.isFinite(Date.parse(session.expiresAt))
    && Date.parse(session.expiresAt) > Date.parse(session.startedAt))) {
    throw new RankingsApiError('The rankings API returned an invalid game session.');
  }
  return {
    id: session.id,
    gameType: session.gameType,
    islandRegion: session.islandRegion,
    startedAt: session.startedAt,
    expiresAt: session.expiresAt,
  };
};

export const parseDeleteResult = (value: unknown): { deleted: number } => {
  const deleted = value && typeof value === 'object' ? (value as { deleted?: unknown }).deleted : undefined;
  if (typeof deleted !== 'number' || !Number.isSafeInteger(deleted) || deleted < 0) {
    throw new RankingsApiError('The rankings API returned an invalid response.');
  }
  return { deleted };
};

export const generateSubmissionId = (): string => {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) {
    return randomUuid;
  }
  return `score_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
};
