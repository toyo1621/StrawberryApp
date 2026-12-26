import type { ApiGameType } from '../gameConfig';
import { normalizePlayerName } from '../domain/rankings';
import { SCORE_REJECTION_CODES } from '../generated/rankingContract';
import type { RankingEntry } from '../types';
import { getPlayerToken, InvalidPlayerIdentityError, updateForPlayerToken } from './playerIdentityService';
import { getPlayerDataRevision, saveForPlayerDataRevision } from './playerDataRevision';
import {
  mergeIntoLocalPlayerHistory,
} from './rankingLocalStore';
import {
  parseRankingEntry,
  isValidGameRegion,
  type PendingScore,
  type SyncResult,
} from './rankingModels';
import {
  loadPendingScores,
  removePendingScores,
} from './rankingPendingQueue';
import {
  RankingsApiError,
  apiRequest,
  hasRankingsApi,
  isTemporaryApiFailure,
} from './rankingsApiClient';
import { RankingPostingDisabledError, withRankingPostingAllowed } from './settingsService';
import { deferPendingSyncFor, isPendingSyncDeferred } from './rankingRetryDelay';
const PENDING_SYNC_BATCH_SIZE = 3;
const DEFINITIVE_CONFLICTS = new Set([
  'Game session has expired.',
  'Game session has already been used.',
  'Submission ID is already in use.',
]);
let activeSync: Promise<SyncResult> | null = null;
let syncPauses = 0;

const isDefinitiveScoreRejection = (error: unknown): boolean => {
  if (!(error instanceof RankingsApiError)) {return false;}
  if (error.code !== undefined) {
    return (error.status === 400 && (error.code === 'NAME_NOT_ALLOWED' || error.code === SCORE_REJECTION_CODES.SESSION_NOT_FOUND))
      || (error.status === 409 && [SCORE_REJECTION_CODES.SESSION_EXPIRED, SCORE_REJECTION_CODES.SESSION_USED,
        SCORE_REJECTION_CODES.SUBMISSION_CONFLICT].some((code) => code === error.code));
  }
  return (error.status === 400 && error.message === 'Game session was not found.')
    || (error.status === 409 && DEFINITIVE_CONFLICTS.has(error.message));
};

export const persistRemoteEntryBestEffort = async (
  gameType: ApiGameType,
  entry: RankingEntry,
  token: string,
): Promise<boolean> => {
  try {
    let retained = false;
    const updated = await updateForPlayerToken(token, async () => {
      retained = await mergeIntoLocalPlayerHistory(gameType, [entry]);
    });
    return updated && retained;
  } catch (error) {
    console.warn('A remote score was saved, but its local history could not be updated.', error);
    return false;
  }
};

export const postPendingScore = async (score: PendingScore, playerToken: string, onlyIfQueued = false): Promise<RankingEntry> => {
  if (!score.gameSessionId) {
    throw new RankingsApiError('A verified game session is required.', 400);
  }
  const entry = await apiRequest('/scores', (value) => {
    const parsed = parseRankingEntry(value);
    const region = (value as { islandRegion?: unknown }).islandRegion;
    if (parsed.id !== score.submissionId || parsed.playerName !== normalizePlayerName(score.playerName)
      || parsed.score !== score.score || parsed.gameType !== score.gameType
      || !isValidGameRegion(score.gameType, region) || region !== score.islandRegion) {
      throw new RankingsApiError('The rankings API returned a different score.');
    }
    return parsed;
  }, {
    method: 'POST',
    headers: { authorization: `Bearer ${playerToken}` },
    body: JSON.stringify({
      submissionId: score.submissionId,
      gameSessionId: score.gameSessionId,
      playerName: score.playerName,
      score: score.score,
      gameType: score.gameType,
      islandRegion: score.islandRegion,
      durationMs: score.durationMs,
    }),
  }, onlyIfQueued ? { beforePost: async () => (await loadPendingScores()).some(({ submissionId }) => submissionId === score.submissionId) } : {});
  return { ...entry, isCurrentPlayer: true };
};

const syncOne = async (score: PendingScore): Promise<'synced' | 'discarded' | 'skipped' | 'stop' | 'blocked'> => {
  if (await isPendingSyncDeferred()) {return 'stop';}
  const stillQueued = (await loadPendingScores()).some(({ submissionId }) => submissionId === score.submissionId);
  if (syncPauses > 0) {return 'stop';}
  if (!stillQueued) {return 'skipped';}
  if (!score.gameSessionId) {return 'discarded';}
  try {
    await withRankingPostingAllowed(async () => undefined);
    const token = await getPlayerToken();
    const entry = await postPendingScore(score, token, true);
    await persistRemoteEntryBestEffort(score.gameType, entry, token);
    return 'synced';
  } catch (error) {
    if (error instanceof InvalidPlayerIdentityError) {throw error;}
    if (isTemporaryApiFailure(error)) {await deferPendingSyncFor(error);}
    if (error instanceof RankingPostingDisabledError || isTemporaryApiFailure(error)) {return 'stop';}
    return isDefinitiveScoreRejection(error) ? 'discarded' : 'blocked';
  }
};

const syncBatch = async (batch: PendingScore[], revision: number): Promise<SyncResult> => {
  const finished = new Set<string>();
  let synced = 0;
  let discarded = 0;
  let blocked = false;
  for (const score of batch) {
    const result = await saveForPlayerDataRevision(revision, () => syncOne(score));
    if (result === 'blocked') {blocked = true; break;}
    if (result === null || result === 'stop') {break;}
    if (result === 'skipped') {continue;}
    if (result === 'synced') {synced += 1;} else {discarded += 1;}
    finished.add(score.submissionId);
  }
  const pending = await saveForPlayerDataRevision(revision, () => removePendingScores(finished));
  return pending === null
    ? { synced: 0, pending: (await loadPendingScores()).length, discarded: 0 }
    : { synced, pending, discarded, ...(blocked && pending > 0 ? { blocked: true as const } : {}) };
};

export const syncPendingScores = async (
  options: { onlineRankingsEnabled?: boolean } = {},
): Promise<SyncResult> => {
  if (options.onlineRankingsEnabled === false || !hasRankingsApi() || syncPauses > 0 || await isPendingSyncDeferred()) {
    return { synced: 0, pending: (await loadPendingScores()).length, discarded: 0 };
  }
  activeSync ??= (async () => {
    const batch = (await loadPendingScores()).slice(0, PENDING_SYNC_BATCH_SIZE);
    if (batch.length === 0) {return { synced: 0, pending: 0, discarded: 0 };}
    const revision = await getPlayerDataRevision().catch(() => null);
    const result = revision === null ? null : await syncBatch(batch, revision);
    return result ?? { synced: 0, pending: (await loadPendingScores()).length, discarded: 0 };
  })().finally(() => { activeSync = null; });
  return activeSync;
};

export const withPendingSyncPaused = async <T>(operation: () => Promise<T>): Promise<T> => {
  // Deletion must run after an already-sent score and before any later queued score.
  syncPauses += 1;
  try {
    await activeSync?.catch(() => undefined);
    return await operation();
  } finally {
    syncPauses -= 1;
  }
};
