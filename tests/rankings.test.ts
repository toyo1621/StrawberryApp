import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPlayerNameValidationError,
  getRankingPositionByEntryId,
  getLeaderboardEntries,
  normalizePlayerName,
} from '../src/domain/rankings';
import { IslandRegion, RankingEntry } from '../src/types';
import { validateScorePlayerName } from '../worker/src/rankingValidation';

const entry = (id: string, playerName: string, score: number, createdAt: string): RankingEntry => ({
  id,
  playerName,
  score,
  gameType: 'strawberry_rush',
  islandRegion: IslandRegion.ALL,
  createdAt,
});

test('player names are normalized consistently for display', () => {
  assert.equal(normalizePlayerName('  佐々木　太郎  '), '佐々木 太郎');
});

test('player names use Unicode characters and reject invisible display controls', () => {
  assert.equal(getPlayerNameValidationError('🍓'.repeat(12)), null);
  assert.match(getPlayerNameValidationError('🍓'.repeat(13)) ?? '', /12文字/);
  assert.match(getPlayerNameValidationError('安全\u202e偽装') ?? '', /使用できない文字/);
  assert.match(getPlayerNameValidationError('名前\u200b') ?? '', /使用できない文字/);
  assert.match(getPlayerNameValidationError('名前\u061c') ?? '', /使用できない文字/);
  assert.match(getPlayerNameValidationError('<script>') ?? '', /使用できない文字/);
});

test('the app and API agree on name normalization, length, and unsafe characters', () => {
  for (const name of ['', '   ', '  佐々木　太郎  ', 'Cafe\u0301', '🍓'.repeat(12), '🍓'.repeat(13),
    '名前\u202e', '名前\u200b', '名前\u061c', '<script>']) {
    const clientError = getPlayerNameValidationError(name);
    let serverValue: string | undefined;
    let serverRejected = false;
    try {serverValue = validateScorePlayerName(name);} catch {serverRejected = true;}
    assert.equal(serverRejected, clientError !== null, `Name validation differs for ${JSON.stringify(name)}`);
    if (!serverRejected) {assert.equal(serverValue, normalizePlayerName(name));}
  }
});

test('leaderboards preserve same-name owners and keep only the current player best', () => {
  const rankings = [
    entry('same-name-owner', 'Player', 18, '2026-01-02T00:00:00.000Z'),
    { ...entry('current-old', ' player ', 10, '2026-01-03T00:00:00.000Z'), isCurrentPlayer: true },
    { ...entry('current-best-late', 'PLAYER', 20, '2026-01-03T00:00:00.000Z'), isCurrentPlayer: true },
    { ...entry('current-best-early', 'PLAYER', 20, '2026-01-01T00:00:00.000Z'), isCurrentPlayer: true },
  ];

  assert.deepEqual(
    getLeaderboardEntries(rankings).map(({ id }) => id),
    ['current-best-early', 'same-name-owner'],
  );
});

test('the current rank uses submission id when names and scores are identical', () => {
  const rankings = [
    entry('another-owner', '同じ名前', 8, '2026-01-01T00:00:00.000Z'),
    entry('current-owner', '同じ名前', 8, '2026-01-02T00:00:00.000Z'),
  ];

  assert.equal(getRankingPositionByEntryId(rankings, 'current-owner'), 2);
  assert.equal(getRankingPositionByEntryId(rankings, 'missing'), null);
  assert.equal(getRankingPositionByEntryId(rankings, null), null);
});

test('hidden players do not promote the displayed public position', () => {
  const rankings = [{ ...entry('visible', '選手', 8, '2026-01-01T00:00:00.000Z'), publicRank: 12 }];
  assert.equal(getRankingPositionByEntryId(rankings, 'visible'), 12);
});
