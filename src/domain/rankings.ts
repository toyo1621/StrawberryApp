import { RankingEntry } from '../types';

export const MAX_PLAYER_NAME_LENGTH = 12;

const UNSAFE_PLAYER_NAME_PATTERN = /[<>\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;

export const normalizePlayerName = (value: string): string => {
  return value.normalize('NFC').trim().replace(/\s+/g, ' ');
};

export const getPlayerNameValidationError = (value: string): string | null => {
  const playerName = normalizePlayerName(value);
  if (!playerName) {
    return 'プレイヤー名を入力してください。';
  }
  if ([...playerName].length > MAX_PLAYER_NAME_LENGTH) {
    return `プレイヤー名は${MAX_PLAYER_NAME_LENGTH}文字までです。`;
  }
  if (UNSAFE_PLAYER_NAME_PATTERN.test(playerName)) {
    return '使用できない文字が含まれています。';
  }
  return null;
};

export const getRankingPositionByEntryId = (
  rankings: RankingEntry[],
  entryId: string | null,
): number | null => {
  if (!entryId) {
    return null;
  }
  const index = rankings.findIndex((entry) => entry.id === entryId);
  return index >= 0 ? rankings[index].publicRank ?? index + 1 : null;
};

const isBetterRanking = (candidate: RankingEntry, current: RankingEntry): boolean => (
  candidate.score > current.score
  || (candidate.score === current.score && candidate.createdAt < current.createdAt)
);

export const getLeaderboardEntries = (
  rankings: RankingEntry[],
  limit = 30,
): RankingEntry[] => {
  const bestByIdentity = new Map<string, RankingEntry>();

  rankings.forEach((entry) => {
    if (!entry.id) {
      return;
    }

    const identity = entry.isCurrentPlayer ? 'current-player' : `entry:${entry.id}`;
    const existing = bestByIdentity.get(identity);
    if (!existing || isBetterRanking(entry, existing)) {
      bestByIdentity.set(identity, entry);
    }
  });

  return [...bestByIdentity.values()]
    .sort((a, b) => b.score - a.score || a.createdAt.localeCompare(b.createdAt))
    .slice(0, limit);
};
