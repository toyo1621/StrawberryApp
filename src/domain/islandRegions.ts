import { IslandRegion, type IslandRegionGroup } from '../types';

const groups: readonly { value: IslandRegionGroup; label: string; count: number }[] = [
  { value: IslandRegion.HOKKAIDO_TOHOKU, label: '北海道・東北', count: 18 },
  { value: IslandRegion.KANTO, label: '関東', count: 16 },
  { value: IslandRegion.CHUBU_KINKI, label: '中部・近畿', count: 25 },
  { value: IslandRegion.CHUGOKU, label: '中国', count: 89 },
  { value: IslandRegion.SHIKOKU, label: '四国', count: 72 },
  { value: IslandRegion.KYUSHU_NORTH, label: '九州北部', count: 90 },
  { value: IslandRegion.KYUSHU_SOUTH, label: '九州南部', count: 59 },
  { value: IslandRegion.OKINAWA, label: '沖縄', count: 46 },
];

// The home screen only needs a summary; tests check these counts against the lazy catalog.
export const ISLAND_REGION_OPTIONS = [
  { value: IslandRegion.ALL, label: '日本全国', count: groups.reduce((total, group) => total + group.count, 0) },
  ...groups,
];

export const getIslandRegionLabel = (region: IslandRegion): string => (
  region === IslandRegion.KYUSHU
    ? '旧九州'
    : ISLAND_REGION_OPTIONS.find((option) => option.value === region)?.label ?? '日本全国'
);
