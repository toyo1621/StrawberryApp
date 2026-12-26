import assert from 'node:assert/strict';
import test from 'node:test';
import { RankingsApiError } from '../src/services/rankingsApiClient';
import { parseRankingEntries, parseScopedRankingEntries } from '../src/services/rankingModels';
import { IslandRegion } from '../src/types';

const entry = {
  id: 'ranking-entry',
  playerName: '選手',
  score: 10,
  gameType: 'strawberry_rush',
  islandRegion: 'all',
  createdAt: '2026-07-22T00:00:00.000Z',
};

test('ranking responses accept only a boolean current-player marker', () => {
  assert.deepEqual(parseRankingEntries([{ ...entry, isCurrentPlayer: true }]), [
    { ...entry, isCurrentPlayer: true },
  ]);
  assert.throws(
    () => parseRankingEntries([{ ...entry, isCurrentPlayer: 'true' }]),
    (error) => error instanceof RankingsApiError,
  );
});

test('ranking records require an ID containing a non-whitespace character', () => {
  for (const id of ['', ' ', '\t\n']) {
    assert.throws(() => parseRankingEntries([{ ...entry, id }]), RankingsApiError);
  }
  assert.equal(parseRankingEntries([entry])[0].id, entry.id);
});

test('ranking records accept only non-negative safe integer scores', () => {
  for (const score of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseRankingEntries([{ ...entry, score }]), RankingsApiError);
  }
  assert.equal(parseRankingEntries([{ ...entry, score: 0 }])[0].score, 0);
});

test('public ranking positions survive parsing and reject invalid counters', () => {
  assert.equal(parseRankingEntries([{ ...entry, publicRank: 42 }])[0].publicRank, 42);
  for (const publicRank of [0, -1, 1.5, NaN, '2', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseRankingEntries([{ ...entry, publicRank }]), RankingsApiError);
  }
});

test('scoped rankings accept legacy missing regions and private island history across regions', () => {
  const { islandRegion: _region, ...legacy } = entry;
  assert.equal(parseScopedRankingEntries([legacy], 'strawberry_rush', IslandRegion.ALL)[0].islandRegion, IslandRegion.ALL);
  const history = [IslandRegion.KANTO, IslandRegion.SHIKOKU].map((region) => ({ ...entry,
    id: region, gameType: 'island_rush', islandRegion: region }));
  assert.deepEqual(parseScopedRankingEntries(history, 'island_rush').map(({ islandRegion }) => islandRegion),
    [IslandRegion.KANTO, IslandRegion.SHIKOKU]);
  assert.throws(() => parseScopedRankingEntries([{ ...entry, islandRegion: null }], 'strawberry_rush'), RankingsApiError);
});
