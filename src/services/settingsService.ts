import AsyncStorage from '@react-native-async-storage/async-storage';

const SETTINGS_KEY = 'app_settings';

export interface AppSettings {
  darkMode: boolean;
  hapticsEnabled: boolean;
  onlineRankingsEnabled: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  darkMode: false,
  hapticsEnabled: true,
  onlineRankingsEnabled: true,
};

let settingsWriteTail: Promise<void> = Promise.resolve();

const withSettingsLock = <T>(operation: () => Promise<T>): Promise<T> => {
  const result = settingsWriteTail.then(async (): Promise<T> => {
    const locks = globalThis.navigator?.locks;
    return locks ? await locks.request('strawberry:settings', operation) : operation();
  });
  settingsWriteTail = result.then(() => undefined, () => undefined);
  return result;
};

const readSettings = async (): Promise<AppSettings> => {
  const stored = await AsyncStorage.getItem(SETTINGS_KEY);
  if (!stored) {
    return { ...DEFAULT_SETTINGS };
  }

  try {
    const parsed = JSON.parse(stored) as Partial<AppSettings> | null;
    if (
      !parsed
      || typeof parsed !== 'object'
      || (parsed.darkMode !== undefined && typeof parsed.darkMode !== 'boolean')
      || (parsed.hapticsEnabled !== undefined && typeof parsed.hapticsEnabled !== 'boolean')
      || (parsed.onlineRankingsEnabled !== undefined
        && typeof parsed.onlineRankingsEnabled !== 'boolean')
    ) {
      throw new Error('Invalid settings shape.');
    }

    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch (error) {
    console.warn('Invalid saved settings; ranking writes remain disabled.', error);
    return { ...DEFAULT_SETTINGS, onlineRankingsEnabled: false };
  }
};

export const loadSettings = async (): Promise<AppSettings> => {
  await settingsWriteTail;
  return readSettings();
};

const writeSettings = async (settings: AppSettings): Promise<void> => {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
};

export const updateSettings = async (
  updates: Partial<AppSettings>,
  hooks: {
    beforeWrite?: (current: AppSettings, next: AppSettings) => Promise<void>;
    afterWrite?: (settings: AppSettings) => Promise<void>;
  } = {},
): Promise<AppSettings> => {
  return withSettingsLock(async () => {
    const currentSettings = await readSettings();
    const newSettings = { ...currentSettings, ...updates };
    await hooks.beforeWrite?.(currentSettings, newSettings);
    await writeSettings(newSettings);
    await hooks.afterWrite?.(newSettings);
    return newSettings;
  });
};

export const clearSettings = async (): Promise<void> => {
  await withSettingsLock(() => AsyncStorage.removeItem(SETTINGS_KEY));
};

export class RankingPostingDisabledError extends Error {
  constructor(readonly afterAttempt = false) {super('Online ranking writes are disabled or preferences could not be read.');}
}

export const withRankingPostingAllowed = <T>(operation: () => Promise<T>): Promise<T> => (
  withSettingsLock(async () => {
    const allowed = await readSettings().then(({ onlineRankingsEnabled }) => onlineRankingsEnabled, () => false);
    if (!allowed) {throw new RankingPostingDisabledError();}
    return operation();
  })
);

export const observeBrowserSettings = (listener: () => void): (() => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SETTINGS_KEY || event.key === null) {listener();}
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
};
