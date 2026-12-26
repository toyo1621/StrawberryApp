import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { PENDING_SYNC_INTERVAL_MS } from '../generated/rankingContract';
import { INVALID_IDENTITY_NOTICE } from '../constants/messages';
import { loadPlayerName } from '../services/playerService';
import { InvalidPlayerIdentityError } from '../services/playerIdentityService';
import { observePlayerDataDeletion } from '../services/playerDataRevision';
import { PENDING_SCORES_KEY } from '../services/playerLinkedStorage';
import { InvalidPendingScoresError, loadPendingScores } from '../services/rankingPendingQueue';
import { syncPendingScores } from '../services/rankingService';
import { DEFAULT_SETTINGS, loadSettings, observeBrowserSettings, type AppSettings } from '../services/settingsService';

export const PENDING_DATA_ERROR = '送信待ちデータを読み込めません。設定でオンラインランキングをオフにすると解除できます。';
const PENDING_SYNC_BLOCKED_ERROR = '公開ランキングに送信できない状態です。送信待ちは保持しています。時間をおいて再度お試しください。';
const PENDING_SYNC_ERROR = '保存待ちの同期状況を確認できません。通信と端末の保存状態を確認してください。';
export const clearPendingSyncError = (current: string | null): string | null => (
  current?.replace(PENDING_SYNC_BLOCKED_ERROR, '').replace(PENDING_SYNC_ERROR, '').trim() || null
);

export const useAppData = () => {
  const [playerName, setPlayerName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>({ ...DEFAULT_SETTINGS });
  const [settingsReady, setSettingsReady] = useState(false);
  const [rankingRevision, setRankingRevision] = useState(0);
  const syncing = useRef(false);

  useEffect(() => {
    let active = true;
    let settingsRead = 0;
    let nameRead = 0;
    const refreshSettings = async () => {
      const request = ++settingsRead;
      try {
        const preferences = await loadSettings();
        if (active && request === settingsRead) {setSettings(preferences);}
      } catch {
        if (active && request === settingsRead) {
          setSettings({ ...DEFAULT_SETTINGS, onlineRankingsEnabled: false });
          setError('設定を読み込めなかったため、公開ランキングへの送信を停止しています。');
        }
      } finally {
        if (active && request === settingsRead) {setSettingsReady(true);}
      }
    };
    const stopObserving = Platform.OS === 'web' && typeof window !== 'undefined'
      ? observeBrowserSettings(() => {void refreshSettings();})
      : undefined;
    const stopObservingDeletion = Platform.OS === 'web' && typeof window !== 'undefined'
      ? observePlayerDataDeletion(() => {nameRead += 1; setPlayerName('');})
      : undefined;
    const browser = Platform.OS === 'web' && typeof window !== 'undefined' ? window : undefined;
    const observeQueueRemoval = (event: StorageEvent) => {
      if ((event.key !== PENDING_SCORES_KEY && event.key !== null)
        || (event.newValue !== null && event.newValue !== '[]')) {return;}
      void loadPendingScores().then((scores) => {
        if (active && scores.length === 0) {setError(clearPendingSyncError);}
      }).catch(() => undefined);
    };
    browser?.addEventListener('storage', observeQueueRemoval);
    void refreshSettings();
    const nameRequest = ++nameRead;
    void loadPlayerName().then((name) => {
      if (active && nameRequest === nameRead) {setPlayerName(name);}
    }).catch(() => {
      if (active && nameRequest === nameRead) {
        setError('保存済みのプレイヤー名を読み込めませんでした。');
      }
    });
    return () => {
      active = false;
      stopObserving?.();
      stopObservingDeletion?.();
      browser?.removeEventListener('storage', observeQueueRemoval);
    };
  }, []);

  useEffect(() => {
    if (!settingsReady || !settings.onlineRankingsEnabled) {return undefined;}
    let active = true;
    let foreground = AppState.currentState === 'active';
    const attemptSync = () => {
      if (!active || !foreground || syncing.current) {return;}
      syncing.current = true;
      void syncPendingScores().then(({ synced, pending, discarded, blocked }) => {
        if (!active) {return;}
        if (synced > 0) {
          setRankingRevision((revision) => revision + 1);
          setNotice(`${synced}件の保存待ちスコアをランキングへ同期しました。`);
          if (!blocked) {
            setError(clearPendingSyncError);
          }
        }
        if (synced === 0 && pending === 0 && !blocked) {setError(clearPendingSyncError);}
        if (discarded > 0 || blocked) {
          setError([
            ...(discarded > 0 ? [`${discarded}件を送信待ちから除外しました。端末履歴を確認してください。`] : []),
            ...(blocked ? [PENDING_SYNC_BLOCKED_ERROR] : []),
          ].join(' '));
        }
      }).catch((syncError: unknown) => {
        if (active && syncError instanceof InvalidPendingScoresError) {
          setError(PENDING_DATA_ERROR);
        } else if (active && syncError instanceof InvalidPlayerIdentityError) {
          setError(INVALID_IDENTITY_NOTICE);
        } else if (active) {
          setError(PENDING_SYNC_ERROR);
        }
        console.warn('Failed to synchronize pending scores.', syncError);
      }).finally(() => {syncing.current = false;});
    };
    const subscription = AppState.addEventListener('change', (state) => {
      foreground = state === 'active';
      attemptSync();
    });
    const interval = setInterval(attemptSync, PENDING_SYNC_INTERVAL_MS);
    const browser = Platform.OS === 'web' && typeof window !== 'undefined' ? window : undefined;
    browser?.addEventListener('online', attemptSync);
    attemptSync();
    return () => {
      active = false;
      subscription.remove();
      clearInterval(interval);
      browser?.removeEventListener('online', attemptSync);
    };
  }, [settingsReady, settings.onlineRankingsEnabled]);

  return {
    playerName, setPlayerName, error, setError, notice, setNotice,
    settings, setSettings, settingsReady, rankingRevision,
  };
};
