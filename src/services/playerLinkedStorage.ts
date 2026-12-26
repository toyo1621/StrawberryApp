import AsyncStorage from '@react-native-async-storage/async-storage';

export const PENDING_SCORES_KEY = 'strawberry_pending_scores_v1';
export const PLAYER_BLOCKS_KEY = 'strawberry_player_blocks_v1';

export const hasUnownedPlayerData = async (): Promise<boolean> => {
  const values = await Promise.all([PENDING_SCORES_KEY, PLAYER_BLOCKS_KEY].map((key) => AsyncStorage.getItem(key)));
  return values.some((value) => {
    if (value === null) {return false;}
    try {
      const parsed: unknown = JSON.parse(value);
      return !Array.isArray(parsed) || parsed.length > 0;
    } catch {return true;}
  });
};
