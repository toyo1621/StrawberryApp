import test from 'node:test';
import assert from 'node:assert/strict';
import {
  API_GAME_TYPES,
  GAME_MODE_CONFIG,
  GAME_MODE_ORDER,
} from '../src/gameConfig';

test('every game mode has one unique API type', () => {
  const apiTypes = GAME_MODE_ORDER.map((mode) => GAME_MODE_CONFIG[mode].apiType);
  assert.equal(new Set(apiTypes).size, GAME_MODE_ORDER.length);
  assert.deepEqual([...apiTypes].sort(), [...API_GAME_TYPES].sort());
});
