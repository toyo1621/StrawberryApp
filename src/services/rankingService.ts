import {
  type ApiGameType,
  GAME_MODE_CONFIG,
} from '../gameConfig';
import {
  getLeaderboardEntries,
  getPlayerNameValidationError,
  normalizePlayerName,
} from '../domain/rankings';
import {
  GameMode,
  IslandRegion,
  type RankingEntry,
  RankingPeriod,
} from '../types';
import {
  clearPlayerIdentity,
  getPlayerToken,
  getStoredPlayerToken,
  InvalidPlayerIdentityError,
  updateForPlayerToken,
} from './playerIdentityService';
import { hasUnownedPlayerData } from './playerLinkedStorage';
import { withPlayerDataDeletion } from './playerDataRevision';
import {
  clearLocalRankingData,
  mergeHistoryById,
  InvalidPlayerHistoryError,
  loadLocalPlayerHistory,
  loadLocalRankingsForGame,
  mergeIntoLocalPlayerHistory,
  replaceLocalLeaderboardSnapshot,
} from './rankingLocalStore';
import {
  generateSubmissionId,
  normalizeIslandRegion,
  parseDeleteResult,
  parseGameSession,
  parseUniqueScopedRankingEntries,
  pendingScoreToEntry,
  type PlayerHistoryResult,
  type PendingScore,
  type RankingFetchResult,
  type RankingGameSession,
  type ScoreMetadata,
  type ScoreSaveResult,
} from './rankingModels';
import {
  clearPendingScores,
  discardPendingScores,
  enqueuePendingScore,
  PendingQueueFullError,
  InvalidPendingScoresError,
  loadPendingScores,
} from './rankingPendingQueue';
import {
  apiRequest,
  buildQuery,
  hasRankingsApi,
  isTemporaryApiFailure,
  RankingsApiError,
} from './rankingsApiClient';
import {
  persistRemoteEntryBestEffort,
  postPendingScore,
  withPendingSyncPaused,
} from './rankingSubmissionService';
import { clearLocalModerationData, getModerationRevision, isModerationCacheUncertain, loadPlayerBlocks } from './moderationService';
import { settleStorageOperations } from './deviceStorageLock';
import { clearPendingSyncDelay, deferPendingSyncFor } from './rankingRetryDelay';
import { RankingPostingDisabledError, withRankingPostingAllowed } from './settingsService';

export { syncPendingScores } from './rankingSubmissionService';
export type {
  PlayerHistoryResult,
  RankingFetchResult,
  RankingGameSession,
  ScoreMetadata,
  ScoreSaveResult,
} from './rankingModels';

const RANKING_LIMIT = 30;
export const PLAYER_HISTORY_FETCH_LIMIT = 100;
export class RankingDeletionUnavailableError extends Error {}

type RankingReadOptions = { requireFresh?: boolean; signal?: AbortSignal };
const superseded: RankingFetchResult = { entries: [], source: 'cache', stale: true };

const fetchRemoteLeaderboard = async (
  gameType: ApiGameType,
  period: RankingPeriod,
  region: IslandRegion,
  options: RankingReadOptions,
): Promise<RankingFetchResult> => {
  const revision = getModerationRevision();
  const wasSuperseded = () => options.signal?.aborted || revision !== getModerationRevision();
  const token = await getStoredPlayerToken();
  const { rankings, stale } = await apiRequest(
    `/rankings${buildQuery({ gameType, period, islandRegion: region, limit: RANKING_LIMIT })}`,
    (body, response) => ({
      rankings: parseUniqueScopedRankingEntries(body, gameType, region),
      stale: response.headers.get('x-rankings-cache') === 'stale',
    }),
    {
      ...(options.requireFresh ? { cache: 'no-store' } : {}),
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
      signal: options.signal,
    },
  );
  if (wasSuperseded()) {return superseded;}
  // An anonymous refresh must not repopulate a shared snapshot with a previous identity's rows.
  if (!token && rankings.some(entry => entry.isCurrentPlayer)) {
    throw new Error('Unexpected owner marker in an anonymous leaderboard.');
  }
  if (period === RankingPeriod.ALL && !stale) {
    const store = async () => {
      if (!wasSuperseded()) {await replaceLocalLeaderboardSnapshot(gameType, region, rankings);}
    };
    try {
      if (token) {
        if (!await updateForPlayerToken(token, store)) {return superseded;}
      } else {
        await store();
      }
    } catch (cacheError) {
      console.warn('Remote rankings loaded, but the local cache could not be updated.', cacheError);
    }
  }
  if (wasSuperseded() || (token && await getStoredPlayerToken() !== token)) {return superseded;}
  return { entries: getLeaderboardEntries(rankings, RANKING_LIMIT), source: 'remote', stale };
};

export const fetchRankingsForModeWithStatus = async (
  mode: GameMode,
  period: RankingPeriod = RankingPeriod.ALL,
  islandRegion: IslandRegion = IslandRegion.ALL,
  options: RankingReadOptions = {},
): Promise<RankingFetchResult> => {
  const gameType = GAME_MODE_CONFIG[mode].apiType;
  const rankingRegion = normalizeIslandRegion(gameType, islandRegion);
  if (hasRankingsApi()) {
    try {
      return await fetchRemoteLeaderboard(gameType, period, rankingRegion, options);
    } catch (error) {
      if (options.signal?.aborted) {throw error;}
      console.warn('Using cached rankings after an API failure.', error);
    }
  }

  if (period !== RankingPeriod.ALL) {
    return { entries: [], source: hasRankingsApi() ? 'cache' : 'local', stale: hasRankingsApi() };
  }
  const localRankings = await loadLocalRankingsForGame(gameType, rankingRegion);
  const blocks = await loadPlayerBlocks().catch(() => null);
  const safeLocalRankings = isModerationCacheUncertain() || blocks === null || blocks.length > 0
    ? localRankings.filter((entry) => entry.isCurrentPlayer)
    : localRankings;
  return {
    entries: getLeaderboardEntries(safeLocalRankings, RANKING_LIMIT),
    source: hasRankingsApi() ? 'cache' : 'local',
    stale: hasRankingsApi(),
  };
};

type LocalSave = { stored: true } | { stored: false; error: unknown };

export const isPublicationUnconfirmed = (reason: Extract<ScoreSaveResult, { publication: 'local' }>['reason']) =>
  reason === 'queue-full' || reason === 'queue-unavailable-after-send' || reason === 'posting-disabled-after-send';

export class ScoreSaveUnconfirmedError extends Error {
  constructor() {super('The local score could not be saved and the public result is unconfirmed.');}
}

const keepPrivateScore = (
  entry: RankingEntry,
  saved: LocalSave,
  reason: Extract<ScoreSaveResult, { publication: 'local' }>['reason'],
): ScoreSaveResult => {
  if (!saved.stored) {
    if (isPublicationUnconfirmed(reason)) {throw new ScoreSaveUnconfirmedError();}
    throw saved.error;
  }
  return { entry, publication: 'local', reason };
};

const submitScore = async (pending: PendingScore, entry: RankingEntry, saved: LocalSave): Promise<ScoreSaveResult> => {
  let token: string;
  try {
    await withRankingPostingAllowed(async () => undefined);
    token = await getPlayerToken();
  } catch (error) {
    return keepPrivateScore(entry, saved, error instanceof RankingPostingDisabledError ? 'posting-disabled' : 'queue-unavailable');
  }

  let published: RankingEntry;
  try {
    published = await postPendingScore(pending, token);
  } catch (error) {
    if (error instanceof RankingPostingDisabledError) {
      return keepPrivateScore(entry, saved, error.afterAttempt ? 'posting-disabled-after-send' : 'posting-disabled');
    }
    if (!isTemporaryApiFailure(error)) {return keepPrivateScore(entry, saved, 'rejected');}
    let queued: boolean;
    try {
      queued = await updateForPlayerToken(token, async () => {
        await withRankingPostingAllowed(() => enqueuePendingScore(pending));
      });
    } catch (queueError) {
      if (queueError instanceof RankingPostingDisabledError) {return keepPrivateScore(entry, saved, 'posting-disabled-after-send');}
      if (queueError instanceof PendingQueueFullError) {return keepPrivateScore(entry, saved, 'queue-full');}
      console.warn('The score could not be queued for later submission.', queueError);
      return keepPrivateScore(entry, saved, 'queue-unavailable-after-send');
    }
    if (!queued) {throw new Error('The player identity was cleared before the score could be queued.');}
    await deferPendingSyncFor(error);
    return { entry, publication: 'pending', localHistorySaved: saved.stored };
  }
  const remoteHistorySaved = await persistRemoteEntryBestEffort(pending.gameType, published, token);
  return { entry: published, publication: 'published', localHistorySaved: saved.stored || remoteHistorySaved };
};

export const saveScoreForMode = async (
  mode: GameMode,
  playerName: string,
  score: number,
  metadata: ScoreMetadata,
): Promise<ScoreSaveResult> => {
  if (!Number.isInteger(metadata.durationMs) || metadata.durationMs < 1_000) {
    throw new Error('A valid game duration is required to save a score.');
  }

  const playerNameError = getPlayerNameValidationError(playerName);
  if (playerNameError) {
    throw new Error(playerNameError);
  }

  const gameType = GAME_MODE_CONFIG[mode].apiType;
  const pending: PendingScore = {
    submissionId: generateSubmissionId(),
    playerName: normalizePlayerName(playerName),
    score,
    gameType,
    islandRegion: normalizeIslandRegion(gameType, metadata.islandRegion),
    durationMs: metadata.durationMs,
    createdAt: new Date().toISOString(),
    ...(metadata.gameSession ? {
      gameSessionId: metadata.gameSession.id,
      gameSessionExpiresAt: metadata.gameSession.expiresAt,
    } : {}),
  };

  // Do not use the device clock to reject a session; the server owns expiry.
  const hasUsableSession = Boolean(
    pending.gameSessionId
    && pending.gameSessionExpiresAt
    && Number.isFinite(Date.parse(pending.gameSessionExpiresAt)),
  );
  const entry = pendingScoreToEntry(pending);
  // A slow or rejected public request must not make a completed game disappear from private history.
  const saved = await mergeIntoLocalPlayerHistory(gameType, [entry], 'new-score').then<LocalSave, LocalSave>(
    (retained) => retained ? { stored: true } : { stored: false, error: new Error('The score was not retained in local history.') },
    (error: unknown) => ({ stored: false, error }),
  );
  return hasRankingsApi() && hasUsableSession
    ? submitScore(pending, entry, saved)
    : keepPrivateScore(entry, saved, 'no-session');
};

export const createRankingGameSession = async (
  mode: GameMode,
  islandRegion: IslandRegion = IslandRegion.ALL,
  playerName?: string,
): Promise<RankingGameSession | null> => {
  if (!hasRankingsApi()) {
    return null;
  }
  const gameType = GAME_MODE_CONFIG[mode].apiType;
  const rankingRegion = normalizeIslandRegion(gameType, islandRegion);
  const allowed = await withRankingPostingAllowed(async () => true).catch((error: unknown) => {
    if (error instanceof RankingPostingDisabledError) {return false;}
    throw error;
  });
  if (!allowed) {return null;}
  const playerToken = await getPlayerToken();
  return apiRequest('/game-sessions', (value) => {
    const session = parseGameSession(value);
    if (session.gameType !== gameType || session.islandRegion !== rankingRegion) {
      throw new RankingsApiError('The rankings API returned an invalid game session.');
    }
    return session;
  }, {
    method: 'POST',
    headers: { authorization: `Bearer ${playerToken}` },
    body: JSON.stringify({ gameType, islandRegion: rankingRegion, ...(playerName === undefined ? {} : { playerName }) }),
  }, { attempts: 1, timeoutMs: 3_000 }).catch((error: unknown) => {
    if (error instanceof RankingPostingDisabledError) {return null;}
    throw error;
  });
};

export const fetchPlayerScoreHistory = async (
  gameType: ApiGameType = 'strawberry_rush',
): Promise<PlayerHistoryResult> => {
  if (hasRankingsApi()) {
    try {
      const playerToken = await getStoredPlayerToken();
      if (!playerToken) {return { entries: await loadLocalPlayerHistory(gameType), source: 'local' };}
      const history = await apiRequest(
        `/players/me/history${buildQuery({ gameType, limit: PLAYER_HISTORY_FETCH_LIMIT })}`,
        (body) => parseUniqueScopedRankingEntries(body, gameType),
        { headers: { authorization: `Bearer ${playerToken}` } },
      );
      try {
        let merged: RankingEntry[] = [];
        await updateForPlayerToken(playerToken, async () => {
          await mergeIntoLocalPlayerHistory(gameType, history);
          merged = mergeHistoryById(await loadLocalPlayerHistory(gameType), history);
        });
        return { entries: merged, source: 'remote' };
      } catch (cacheError) {
        if (cacheError instanceof InvalidPlayerHistoryError) {throw cacheError;}
        console.warn('Remote score history loaded, but the local cache could not be updated.', cacheError);
      }
      try {
        let merged: RankingEntry[] = [];
        await updateForPlayerToken(playerToken, async () => {
          merged = mergeHistoryById(await loadLocalPlayerHistory(gameType), history);
        });
        return { entries: merged, source: 'storage-unavailable' };
      } catch (readError) {
        if (readError instanceof InvalidPlayerHistoryError || readError instanceof InvalidPlayerIdentityError) {throw readError;}
        return { entries: await getStoredPlayerToken() === playerToken ? history : [], source: 'storage-unavailable' };
      }
    } catch (error) {
      if (error instanceof InvalidPlayerHistoryError) {throw error;}
      if (error instanceof InvalidPlayerIdentityError) {
        return { entries: await loadLocalPlayerHistory(gameType), source: 'invalid-identity' };
      }
      console.warn('Using cached score history after an API failure.', error);
      return { entries: await loadLocalPlayerHistory(gameType), source: 'unavailable' };
    }
  }

  return { entries: await loadLocalPlayerHistory(gameType), source: 'local' };
};

const clearRankingData = async (): Promise<void> => {
  await settleStorageOperations([clearLocalRankingData(), clearPendingScores(), clearPendingSyncDelay()]);
};

export const discardPendingRankingScores = (): Promise<number | null> => discardPendingScores();

export const deletePlayerRankingData = (clearAdditionalData?: () => Promise<void>): Promise<number> => withPendingSyncPaused(() => withPlayerDataDeletion(async (invalidate) => {
  const playerToken = await getStoredPlayerToken();
  if (!playerToken && await hasUnownedPlayerData()) {throw new InvalidPlayerIdentityError('The player identity is missing.');}
  try {await loadPendingScores();} catch (error) {
    if (!(error instanceof InvalidPendingScoresError)) {throw error;}
  }
  let deleted = 0;
  if (playerToken) {
    if (!hasRankingsApi()) {throw new RankingDeletionUnavailableError('Rankings API URL is not configured.');}
    const result = await apiRequest('/players/me/scores', parseDeleteResult, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${playerToken}` },
    });
    deleted = result.deleted;
  }
  await invalidate();
  await clearPlayerIdentity(async () => {
    await clearRankingData();
    await clearLocalModerationData();
    await clearAdditionalData?.();
  });
  return deleted;
}));
