import { ISLANDS } from '../data/islands';
import { Island, IslandRegion } from '../types';

export const islandLabel = (island: Island): string => `${island.name}（${island.prefecture}）`;

export const getIslandsForRegion = (region: IslandRegion): readonly Island[] => (
  region === IslandRegion.ALL
    ? ISLANDS
    : region === IslandRegion.KYUSHU
      ? ISLANDS.filter((island) => (
          island.region === IslandRegion.KYUSHU_NORTH
          || island.region === IslandRegion.KYUSHU_SOUTH
        ))
    : ISLANDS.filter((island) => island.region === region)
);

export type IslandRound = {
  choices: [Island, Island];
  correctIndex: 0 | 1;
  targetIsland: Island;
};

const randomIndex = (length: number, random: () => number): number => (
  Math.min(length - 1, Math.floor(random() * length))
);

export const createIslandRound = (
  pool: readonly Island[],
  random: () => number = Math.random,
): IslandRound => {
  if (pool.length < 2) {
    throw new Error('Island mode requires at least two islands.');
  }

  const firstIndex = randomIndex(pool.length, random);
  const secondOffset = randomIndex(pool.length - 1, random);
  const secondIndex = secondOffset >= firstIndex ? secondOffset + 1 : secondOffset;
  const choices: [Island, Island] = [pool[firstIndex], pool[secondIndex]];
  const correctIndex = randomIndex(2, random) as 0 | 1;

  return {
    choices,
    correctIndex,
    targetIsland: choices[correctIndex],
  };
};
