import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ApiGameType } from '../gameConfig';
import { withDeviceStorageLock } from './deviceStorageLock';
import { PENDING_SCORES_KEY } from './playerLinkedStorage';
import { getStoredPlayerToken, InvalidPlayerIdentityError } from './playerIdentityService';
import {
  isApiGameType,
  isValidGameRegion,
  normalizeIslandRegion,
  type PendingScore,
} from './rankingModels';

export const PENDING_SCORE_LIMIT = 50;

export class InvalidPendingScoresError extends Error {
  constructor() {super('Invalid pending score data.');}
}

export class PendingQueueFullError extends Error {
  constructor() {super('Pending score queue is full.');}
}

const withPendingQueueLock = <T>(operation: () => Promise<T>): Promise<T> => (
  withDeviceStorageLock(PENDING_SCORES_KEY, operation)
);

const isValidPendingRegion = (gameType: ApiGameType, region: unknown): boolean => (
  region === undefined || isValidGameRegion(gameType, region)
);

const hasValidPendingMeasurements = (score: Partial<PendingScore>): score is Partial<PendingScore> & Pick<PendingScore, 'score' | 'durationMs' | 'createdAt'> => (
  typeof score.score === 'number' && Number.isSafeInteger(score.score) && score.score >= 0
  && typeof score.durationMs === 'number' && Number.isSafeInteger(score.durationMs) && score.durationMs >= 1_000
  && typeof score.createdAt === 'string' && Number.isFinite(Date.parse(score.createdAt))
);

const parsePendingScores = (stored: string | null): PendingScore[] => {
  if (stored === null) {
    return [];
  }

  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {throw new InvalidPendingScoresError();}
  if (!Array.isArray(value)) {throw new InvalidPendingScoresError();}
  const seenIds = new Set<string>();
  return value.map((item): PendingScore => {
    if (!item || typeof item !== 'object') {
      throw new InvalidPendingScoresError();
    }
    const score = item as Partial<PendingScore>;
    if (!(typeof score.submissionId === 'string' && score.submissionId.trim().length > 0
      && typeof score.playerName === 'string'
      && hasValidPendingMeasurements(score)
      && isApiGameType(score.gameType)
      && (score.gameSessionId === undefined || (typeof score.gameSessionId === 'string' && score.gameSessionId.trim().length > 0))
      && (score.gameSessionExpiresAt === undefined || (
        typeof score.gameSessionExpiresAt === 'string'
        && Number.isFinite(Date.parse(score.gameSessionExpiresAt))
      )))) {
      throw new InvalidPendingScoresError();
    }
    if (seenIds.has(score.submissionId)) {throw new InvalidPendingScoresError();}
    seenIds.add(score.submissionId);
    if (!isValidPendingRegion(score.gameType, score.islandRegion)) {throw new InvalidPendingScoresError();}

    return {
      submissionId: score.submissionId,
      playerName: score.playerName,
      score: score.score as number,
      gameType: score.gameType,
      islandRegion: normalizeIslandRegion(score.gameType, score.islandRegion),
      durationMs: score.durationMs as number,
      createdAt: score.createdAt,
      ...(score.gameSessionId ? { gameSessionId: score.gameSessionId } : {}),
      ...(score.gameSessionExpiresAt
        ? { gameSessionExpiresAt: score.gameSessionExpiresAt }
        : {}),
    };
  });
};

const readPendingScores = async (): Promise<PendingScore[]> => {
  const stored = await AsyncStorage.getItem(PENDING_SCORES_KEY);
  const scores = parsePendingScores(stored);
  const sanitized = JSON.stringify(scores);
  if (stored !== null && stored !== sanitized) {
    const token = await getStoredPlayerToken().catch(() => null);
    const original = JSON.parse(stored) as Record<string, unknown>[];
    if (original.some((entry) => Object.prototype.hasOwnProperty.call(entry, 'playerToken')
      && (!token || entry.playerToken !== token))) {
      throw new InvalidPlayerIdentityError('The queued player identity cannot be verified.');
    }
    if (token) {await AsyncStorage.setItem(PENDING_SCORES_KEY, sanitized);}
  }
  return scores;
};

const writePendingScores = async (scores: PendingScore[]): Promise<void> => {
  await AsyncStorage.setItem(PENDING_SCORES_KEY, JSON.stringify(scores));
};

export const loadPendingScores = (): Promise<PendingScore[]> => (
  withPendingQueueLock(readPendingScores)
);

export const enqueuePendingScore = (score: PendingScore): Promise<void> => (
  withPendingQueueLock(async () => {
    const current = await readPendingScores();
    const withoutDuplicate = current.filter((item) => item.submissionId !== score.submissionId);
    if (withoutDuplicate.length === current.length && current.length >= PENDING_SCORE_LIMIT) {
      throw new PendingQueueFullError();
    }
    await writePendingScores([...withoutDuplicate, score]);
  })
);

export const removePendingScores = (ids: ReadonlySet<string>): Promise<number> => (
  withPendingQueueLock(async () => {
    const current = await readPendingScores();
    const retained = current.filter(({ submissionId }) => !ids.has(submissionId));
    if (retained.length !== current.length) {await writePendingScores(retained);}
    return retained.length;
  })
);

export const clearPendingScores = (): Promise<void> => (
  withPendingQueueLock(async () => {
    await AsyncStorage.removeItem(PENDING_SCORES_KEY);
  })
);

export const discardPendingScores = (): Promise<number | null> => (
  withPendingQueueLock(async () => {
    let count: number | null;
    try {count = parsePendingScores(await AsyncStorage.getItem(PENDING_SCORES_KEY)).length;} catch (error) {
      if (!(error instanceof InvalidPendingScoresError)) {throw error;}
      count = null;
    }
    await AsyncStorage.removeItem(PENDING_SCORES_KEY);
    return count;
  })
);
