import React, { lazy, Suspense, useState, useCallback, useRef } from 'react';
import { StatusBar } from 'expo-status-bar';
import { GameState, GameMode, IslandRegion } from './types';
import ErrorBoundary from './components/ErrorBoundary';
import { GameViewport } from './components/GameViewport';
import AppScreenRouter, { AppLoadingFallback } from './components/AppScreenRouter';
import {
  deletePlayerRankingData,
  createRankingGameSession,
  discardPendingRankingScores,
  ScoreSaveUnconfirmedError,
} from './services/rankingService';
import type { RankingGameSession } from './services/rankingService';
import { clearPlayerName, savePlayerNameForRevision } from './services/playerService';
import { clearSettings, DEFAULT_SETTINGS, type AppSettings } from './services/settingsService';
import { clearPendingSyncError, PENDING_DATA_ERROR, useAppData } from './hooks/useAppData';
import { INVALID_IDENTITY_NOTICE } from './constants/messages';
import { useScreenAnnouncement } from './hooks/useScreenAnnouncement';
import { useHardwareBackNavigation } from './hooks/useHardwareBackNavigation';
import { useAppNavigation } from './hooks/useAppNavigation';
import { saveGameResult, type GameResultOutcome } from './services/gameResultService';
import { isRankingModerationError } from './services/rankingsApiClient';
import { readPlayerDataRevisionSnapshot, saveForPlayerDataRevision } from './services/playerDataRevision';
import { InvalidPlayerIdentityError } from './services/playerIdentityService';
import { elapsedTimeNow } from './domain/elapsedTime';

const StrawberryJuiceOverlay = lazy(() => import('./components/game/StrawberryJuiceOverlay')
  .catch(() => ({ default: () => null })));

const App: React.FC = () => {
  const {
    playerName, setPlayerName, settingsReady, rankingRevision,
    error, setError, notice, setNotice, settings, setSettings,
  } = useAppData();
  const [gameState, setGameState] = useState<GameState>(GameState.START);
  const [gameMode, setGameMode] = useState<GameMode>(GameMode.STRAWBERRY);
  const [islandRegion, setIslandRegion] = useState<IslandRegion>(IslandRegion.ALL);
  const [currentScore, setCurrentScore] = useState<number>(0);
  const [memoryAnswer, setMemoryAnswer] = useState<string>('');
  const [firstDistractor, setFirstDistractor] = useState<string>('');
  const [isSavingScore, setIsSavingScore] = useState<boolean>(false);
  const [isPreparingGame, setIsPreparingGame] = useState<boolean>(false);
  const preparingGameRef = useRef(false);
  const navigation = useAppNavigation(setGameState);
  const [juiceTrigger, setJuiceTrigger] = useState(0);
  const handleShowJuice = useCallback((show: boolean) => {
    setJuiceTrigger((previous) => show ? previous + 1 : 0);
  }, []);
  const gameStartedAtRef = useRef<number | null>(null);
  const gameplayDurationMsRef = useRef<number | null>(null);
  const gameSessionRef = useRef<RankingGameSession | null>(null);
  const invalidGameIdentityRef = useRef(false);
  const playerDataRevisionRef = useRef<number | null>(null);
  const gamePlayerNameRef = useRef('');
  const [gameResult, setGameResult] = useState<GameResultOutcome | null>(null);
  useScreenAnnouncement(gameState);

  const recordGameTimerStart = useCallback((startedAt: number) => {
    gameStartedAtRef.current = startedAt;
  }, []);
  const enterGame = useCallback((mode: GameMode) => {
    gameStartedAtRef.current = elapsedTimeNow();
    gameplayDurationMsRef.current = null;
    if (mode === GameMode.STRAWBERRY) {
      setJuiceTrigger(0);
      setGameState(GameState.PLAYING);
    } else if (mode === GameMode.ISLAND) {
      setGameState(GameState.ISLAND_PLAYING);
    } else if (mode === GameMode.COLOR) {
      setGameState(GameState.COLOR_PLAYING);
    } else {
      setGameState(GameState.FLAG_PLAYING);
    }
  }, []);

  const prepareGameSession = useCallback(async (mode: GameMode, selectedIslandRegion: IslandRegion, name: string) => {
    try {
      return await createRankingGameSession(mode, selectedIslandRegion, name);
    } catch (sessionError) {
      if (isRankingModerationError(sessionError)) {throw sessionError;}
      invalidGameIdentityRef.current = sessionError instanceof InvalidPlayerIdentityError;
      console.warn('Starting an offline-only game after session creation failed.', sessionError);
      return null;
    }
  }, []);

  const handleGameStart = useCallback(async (name: string, mode: GameMode, selectedIslandRegion: IslandRegion) => {
    if (!settingsReady || isSavingScore || preparingGameRef.current) {return;}
    preparingGameRef.current = true;
    setIsPreparingGame(true);
    setError(null);
    setNotice(null);
    invalidGameIdentityRef.current = false;
    const rankingRegion = mode === GameMode.ISLAND ? selectedIslandRegion : IslandRegion.ALL;
    try {
      playerDataRevisionRef.current = await readPlayerDataRevisionSnapshot().catch(() => null);
      if (!await savePlayerNameForRevision(name, playerName, playerDataRevisionRef.current)) {
        setError('プレイヤーデータが削除されたため、ゲームを開始しませんでした。'); return;
      }
      gameSessionRef.current = settings.onlineRankingsEnabled && playerDataRevisionRef.current !== null
        ? await prepareGameSession(mode, rankingRegion, name)
        : null;
      if (playerDataRevisionRef.current !== null
        && await readPlayerDataRevisionSnapshot().catch(() => null) !== playerDataRevisionRef.current) {
        gameSessionRef.current = null;
        setError('プレイヤーデータが削除されたため、ゲームを開始しませんでした。');
        return;
      }
      setPlayerName(name);
      gamePlayerNameRef.current = name;
      setGameMode(mode);
      setIslandRegion(selectedIslandRegion);
      setCurrentScore(0);
      setGameResult(null);
      setMemoryAnswer('');
      setFirstDistractor('');
      if (playerDataRevisionRef.current === null) {
        setNotice('端末の保存状態を確認できないため、このゲームのスコアは保存されません。');
      } else if (!settings.onlineRankingsEnabled) {
        setNotice('オンラインランキングはオフです。このゲームのスコアは端末だけに保存されます。');
      } else if (!gameSessionRef.current) {
        setNotice('公開ランキングに参加せず開始しました。このゲームのスコアは端末だけに保存されます。');
      }
      enterGame(mode);
    } finally {
      preparingGameRef.current = false;
      setIsPreparingGame(false);
    }
  }, [enterGame, isSavingScore, playerName, prepareGameSession, setError, setNotice, setPlayerName, settings.onlineRankingsEnabled, settingsReady]);

  const handleMemoryGame = useCallback((score: number, lastDistractor: string, firstDistractor: string, endedAt: number) => {
    gameplayDurationMsRef.current = Math.max(
      1_000,
      endedAt - (gameStartedAtRef.current ?? endedAt),
    );
    setCurrentScore(score);
    setMemoryAnswer(lastDistractor);
    setFirstDistractor(firstDistractor);
    setGameState(GameState.MEMORY_GAME);
  }, []);

  const handleMemoryGame2 = useCallback((score: number) => {
    setCurrentScore(score);
    setGameState(GameState.MEMORY_GAME_2);
  }, []);

  const handleGameOver = useCallback(async (score: number, endedAt?: number) => {
    setCurrentScore(score);
    setGameState(GameState.GAME_OVER);
    const durationMs = gameplayDurationMsRef.current ?? Math.max(
      1_000,
      (endedAt ?? elapsedTimeNow()) - (gameStartedAtRef.current ?? endedAt ?? elapsedTimeNow()),
    );

    if (gamePlayerNameRef.current && score > 0) {
      setIsSavingScore(true);
      setError(invalidGameIdentityRef.current ? INVALID_IDENTITY_NOTICE : null);
      try {
        const revision = playerDataRevisionRef.current;
        if (revision === null) {
          setNotice('端末の保存状態を確認できなかったため、スコアは保存しませんでした。');
          return;
        }
        const result = await saveForPlayerDataRevision(revision, () => saveGameResult({
          gameMode,
          islandRegion,
          playerName: gamePlayerNameRef.current,
          score,
          durationMs,
          gameSession: gameSessionRef.current,
          onlineRankingsEnabled: settings.onlineRankingsEnabled,
        }));
        if (!result) {
          setNotice('プレイヤーデータ削除前に始まったゲームのスコアは保存しませんでした。');
          return;
        }
        setGameResult(result);
        setNotice(result.notice);
        setError([result.warning, invalidGameIdentityRef.current ? INVALID_IDENTITY_NOTICE : null].filter(Boolean).join(' ') || null);
      } catch (saveError) {
        console.error('Failed to save score:', saveError);
        const message = isRankingModerationError(saveError) ? saveError.message
          : saveError instanceof ScoreSaveUnconfirmedError ? '端末に保存できず、公開の成否も確認できませんでした。'
          : 'スコアを保存できませんでした。端末の空き容量と通信状態を確認してください。';
        setError([message, invalidGameIdentityRef.current ? INVALID_IDENTITY_NOTICE : null].filter(Boolean).join(' '));
      } finally {
        gameSessionRef.current = null;
        gameStartedAtRef.current = null;
        gameplayDurationMsRef.current = null;
        playerDataRevisionRef.current = null;
        setIsSavingScore(false);
      }
    } else {
      if (score === 0) {
        setNotice('0点のためランキングには送信されませんでした。');
      }
      if (invalidGameIdentityRef.current) {setError(INVALID_IDENTITY_NOTICE);}
      gameSessionRef.current = null;
      gameStartedAtRef.current = null;
      gameplayDurationMsRef.current = null;
    }
  }, [gameMode, islandRegion, setError, setNotice, settings.onlineRankingsEnabled]);

  const handleRestart = useCallback(() => {
    if (isSavingScore || preparingGameRef.current) {return;}
    gameSessionRef.current = null;
    gameStartedAtRef.current = null;
    gameplayDurationMsRef.current = null;
    setGameResult(null);
    setGameState(GameState.START);
  }, [isSavingScore]);
  const handleHardwareBack = useCallback((destination: GameState) => {
    if (destination === GameState.START) {handleRestart();} else {setGameState(destination);}
  }, [handleRestart]);
  useHardwareBackNavigation(gameState, handleHardwareBack);

  const handlePlayAgain = useCallback(async () => {
    try {
      await handleGameStart(playerName, gameMode, islandRegion);
    } catch (startError) {
      setError(isRankingModerationError(startError) ? startError.message : 'ゲームを開始できませんでした。');
    }
  }, [gameMode, handleGameStart, islandRegion, playerName, setError]);

  const handleSettingsChanged = useCallback(async (newSettings: AppSettings) => {
    setSettings(newSettings);
    if (!newSettings.onlineRankingsEnabled) {
      gameSessionRef.current = null;
      const discarded = await discardPendingRankingScores();
      setError((current) => current === PENDING_DATA_ERROR ? null : clearPendingSyncError(current));
      if (discarded === null) {setNotice('読み取れなかった公開送信待ちを解除しました。端末履歴は削除していません。');}
      else if (discarded > 0) {
        setNotice(`${discarded}件の公開送信待ちを解除しました。端末履歴は削除していません。`);
      }
    }
  }, [setError, setNotice, setSettings]);
  const handleNameChanged = useCallback((name: string) => {
    setPlayerName(name);
  }, [setPlayerName]);

  const handleDeleteData = useCallback(async () => {
    const deleted = await deletePlayerRankingData(async () => { await clearPlayerName(); await clearSettings(); });
    setPlayerName('');
    setSettings({ ...DEFAULT_SETTINGS });
    setError(null);
    setNotice(`${deleted}件の公開スコアと、この端末に保存したデータを削除しました。`);
    setGameState(GameState.START);
    return deleted;
  }, [setError, setNotice, setPlayerName, setSettings]);

  return (
    <ErrorBoundary darkMode={settings.darkMode}>
      <GameViewport darkMode={settings.darkMode}>
        <StatusBar style={settings.darkMode ? "light" : "dark"} />
        <Suspense fallback={<AppLoadingFallback darkMode={settings.darkMode} />}>
          <AppScreenRouter
            state={{
              gameState,
              gameMode,
              islandRegion,
              currentScore,
              memoryAnswer,
              firstDistractor,
              rankingRevision,
              gameResult,
              playerName,
              error,
              notice,
              settings,
              settingsReady,
              isPreparingGame,
              isSavingScore,
            }}
            actions={{
              onGameStart: handleGameStart,
              onGameOver: handleGameOver,
              onGameTimerStart: recordGameTimerStart,
              onMemoryGame: handleMemoryGame,
              onMemoryGame2: handleMemoryGame2,
              onShowJuice: handleShowJuice,
              onRestart: handleRestart,
              onPlayAgain: handlePlayAgain,
              onShowRules: () => {if (!preparingGameRef.current) {navigation.showRules();}},
              onBackFromRules: navigation.backFromRules,
              onShowMyPage: () => {if (!preparingGameRef.current) {navigation.showMyPage();}},
              onBackFromMyPage: navigation.backFromMyPage,
              onNameChanged: handleNameChanged,
              onShowSettings: navigation.showSettings,
              onBackFromSettings: navigation.backFromSettings,
              onSettingsChanged: handleSettingsChanged,
              onShowPrivacyPolicy: navigation.showPrivacyPolicy,
              onBackFromPrivacyPolicy: navigation.backFromPrivacyPolicy,
              onShowTermsOfService: navigation.showTermsOfService,
              onBackFromTermsOfService: navigation.backFromTermsOfService,
              onDeleteData: handleDeleteData,
              onDismissError: () => setError(null),
              onDismissNotice: () => setNotice(null),
            }}
          />
        </Suspense>
        {gameState === GameState.PLAYING && (
          <Suspense fallback={null}><StrawberryJuiceOverlay trigger={juiceTrigger} /></Suspense>
        )}
      </GameViewport>
    </ErrorBoundary>
  );
};

export default App;
