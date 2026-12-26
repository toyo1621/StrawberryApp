import {
  GameMode,
  IslandRegion,
  type RankingEntry,
} from '../types';
import { GAME_SESSION_TTL_MS } from '../generated/rankingContract';
import { PENDING_SCORE_LIMIT } from './rankingPendingQueue';
import {
  saveScoreForMode,
  isPublicationUnconfirmed,
  type RankingGameSession,
} from './rankingService';

export type GameResultOutcome = {
  entry: RankingEntry;
  publication: 'published' | 'pending' | 'local';
  publicationUnconfirmed: boolean;
  notice: string;
  warning: string | null;
};

type SaveGameResultOptions = {
  gameMode: GameMode;
  islandRegion: IslandRegion;
  playerName: string;
  score: number;
  durationMs: number;
  gameSession: RankingGameSession | null;
  onlineRankingsEnabled: boolean;
};

const GAME_SESSION_TTL_MINUTES = GAME_SESSION_TTL_MS / 60_000;

export const saveGameResult = async ({
  gameMode,
  islandRegion,
  playerName,
  score,
  durationMs,
  gameSession,
  onlineRankingsEnabled,
}: SaveGameResultOptions): Promise<GameResultOutcome> => {
  const result = await saveScoreForMode(gameMode, playerName, score, {
    durationMs,
    islandRegion,
    gameSession,
  });
  let notice: string;
  let warning: string | null = null;
  if (result.publication === 'pending') {
    notice = result.localHistorySaved
      ? `公開保存を確認できなかったため端末に保存しました。公開にはゲーム開始から${GAME_SESSION_TTL_MINUTES}分以内の受理が必要です。期限後も受理済みか確認します。`
      : `公開保存を確認できなかったため送信待ちとして一時保存しました。公開にはゲーム開始から${GAME_SESSION_TTL_MINUTES}分以内の受理が必要です。期限後も受理済みか確認します。`;
  } else if (result.publication === 'published') {
    notice = 'ランキングにスコアを保存しました。';
  } else if (result.reason === 'posting-disabled-after-send') {
    notice = 'スコアを端末履歴に保存しました。';
    warning = '送信後にランキングへの投稿が停止されました。公開の成否は未確認です。再送は行いません。';
  } else if (result.reason === 'posting-disabled') {
    notice = '公開ランキングへの送信は停止されています。スコアを端末履歴に保存しました。';
  } else if (result.reason === 'no-session') {
    notice = onlineRankingsEnabled
      ? '公開ランキングに参加せず開始したため、スコアは端末履歴だけに保存しました。'
      : 'オンラインランキングはオフです。スコアを端末履歴に保存しました。';
  } else {
    notice = 'スコアを端末履歴に保存しました。';
    warning = result.reason === 'rejected' ? '公開ランキングへの投稿は受け付けられませんでした。'
      : result.reason === 'queue-full' ? `保存待ちが${PENDING_SCORE_LIMIT}件の上限に達したため、今回のスコアは送信待ちに追加できませんでした。公開の成否は未確認です。`
      : result.reason === 'queue-unavailable-after-send' ? '送信待ちに追加できませんでした。公開の成否は未確認です。'
      : '公開ランキングの送信待ちに追加できませんでした。';
  }

  if (result.publication !== 'local' && !result.localHistorySaved) {
    const historyWarning = '端末のスコア履歴には保存できませんでした。';
    warning = warning ? `${warning} ${historyWarning}` : historyWarning;
  }

  return {
    entry: result.entry,
    publication: result.publication,
    publicationUnconfirmed: result.publication === 'local' && isPublicationUnconfirmed(result.reason),
    notice,
    warning,
  };
};
