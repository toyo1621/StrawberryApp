import AsyncStorage from '@react-native-async-storage/async-storage';
import { PLAYER_NAME_KEY, saveForPlayerDataRevision } from './playerDataRevision';

export const savePlayerNameForRevision = async (name: string, currentName: string, revision: number | null): Promise<boolean> => {
  if (name === currentName || revision === null) {return true;}
  return await saveForPlayerDataRevision(revision, async () => {await AsyncStorage.setItem(PLAYER_NAME_KEY, name); return true;}) ?? false;
};

export const loadPlayerName = async (): Promise<string> => {
  const name = await AsyncStorage.getItem(PLAYER_NAME_KEY);
  return name || '';
};

export const clearPlayerName = async (): Promise<void> => {
  await AsyncStorage.removeItem(PLAYER_NAME_KEY);
};
