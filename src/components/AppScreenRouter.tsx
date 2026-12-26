import React, { lazy } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import type { AppSettings } from '../services/settingsService';
import type { GameResultOutcome } from '../services/gameResultService';
import {
  GameMode,
  GameState,
  IslandRegion,
} from '../types';
import { appStyles as styles } from '../App.styles';
import StartScreen from './StartScreen';
const GameScreen = lazy(() => import('./GameScreen'));
const IslandGameScreen = lazy(() => import('./IslandGameScreen'));
const FlagGameScreen = lazy(() => import('./FlagGameScreen'));
const ColorGameScreen = lazy(() => import('./ColorGameScreen'));
const MemoryGameScreen = lazy(() => import('./MemoryGameScreen'));
const MemoryGame2Screen = lazy(() => import('./MemoryGame2Screen'));
const GameOverScreen = lazy(() => import('./GameOverScreen'));
const RulesScreen = lazy(() => import('./RulesScreen'));
const MyPageScreen = lazy(() => import('./MyPageScreen'));
const PrivacyPolicyScreen = lazy(() => import('./PrivacyPolicyScreen'));
const TermsOfServiceScreen = lazy(() => import('./TermsOfServiceScreen'));
const SettingsScreen = lazy(() => import('./SettingsScreen'));
type AppScreenState = {
  gameState: GameState;
  gameMode: GameMode;
  islandRegion: IslandRegion;
  currentScore: number;
  memoryAnswer: string;
  firstDistractor: string;
  rankingRevision: number;
  gameResult: GameResultOutcome | null;
  playerName: string;
  error: string | null;
  notice: string | null;
  settings: AppSettings;
  settingsReady: boolean;
  isPreparingGame: boolean;
  isSavingScore: boolean;
};
type AppScreenActions = {
  onGameStart: (name: string, mode: GameMode, region: IslandRegion) => void;
  onGameOver: (score: number, endedAt?: number) => void;
  onGameTimerStart: (startedAt: number) => void;
  onMemoryGame: (score: number, lastDistractor: string, firstDistractor: string, endedAt: number) => void;
  onMemoryGame2: (score: number) => void;
  onShowJuice: (show: boolean) => void;
  onRestart: () => void;
  onPlayAgain: () => void;
  onShowRules: () => void;
  onBackFromRules: () => void;
  onShowMyPage: () => void;
  onBackFromMyPage: () => void;
  onNameChanged: (name: string) => void;
  onShowSettings: () => void;
  onBackFromSettings: () => void;
  onSettingsChanged: (settings: AppSettings) => void;
  onShowPrivacyPolicy: () => void;
  onBackFromPrivacyPolicy: () => void;
  onShowTermsOfService: () => void;
  onBackFromTermsOfService: () => void;
  onDeleteData: () => Promise<number>;
  onDismissError: () => void;
  onDismissNotice: () => void;
};
type AppScreenRouterProps = {
  state: AppScreenState;
  actions: AppScreenActions;
};

export const AppLoadingFallback = ({ darkMode }: { darkMode: boolean }) => (
  <View style={styles.loadingScreen} accessibilityViewIsModal>
    <ActivityIndicator
      accessibilityLabel="画面を読み込み中"
      size="large"
      color={darkMode ? '#f9a8d4' : '#be185d'}
    />
    <Text
      accessibilityLiveRegion="polite"
      style={[styles.loadingText, darkMode && styles.loadingTextDark]}
    >
      画面を読み込み中...
    </Text>
  </View>
);

const AppScreenRouter: React.FC<AppScreenRouterProps> = (props) => {
  const { actions } = props;
  const {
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
  } = props.state;

  switch (gameState) {
    case GameState.PLAYING:
      return <GameScreen onGameOver={actions.onGameOver} onMemoryGame={actions.onMemoryGame} onTimerStart={actions.onGameTimerStart} hapticsEnabled={settings.hapticsEnabled} darkMode={settings.darkMode} onShowJuice={actions.onShowJuice} onBackToHome={actions.onRestart} />;
    case GameState.ISLAND_PLAYING:
      return (
        <IslandGameScreen key={islandRegion} region={islandRegion} onGameOver={actions.onGameOver}
          onTimerStart={actions.onGameTimerStart} hapticsEnabled={settings.hapticsEnabled}
          darkMode={settings.darkMode} onBackToHome={actions.onRestart} />
      );
    case GameState.FLAG_PLAYING:
      return <FlagGameScreen onGameOver={actions.onGameOver} onTimerStart={actions.onGameTimerStart} hapticsEnabled={settings.hapticsEnabled} darkMode={settings.darkMode} onBackToHome={actions.onRestart} />;
    case GameState.COLOR_PLAYING:
      return <ColorGameScreen onGameOver={actions.onGameOver} onTimerStart={actions.onGameTimerStart} hapticsEnabled={settings.hapticsEnabled} darkMode={settings.darkMode} onBackToHome={actions.onRestart} />;
    case GameState.MEMORY_GAME:
      return <MemoryGameScreen currentScore={currentScore} correctAnswer={memoryAnswer} onComplete={actions.onMemoryGame2} darkMode={settings.darkMode} />;
    case GameState.MEMORY_GAME_2:
      return <MemoryGame2Screen currentScore={currentScore} correctAnswer={firstDistractor} onComplete={actions.onGameOver} darkMode={settings.darkMode} />;
    case GameState.GAME_OVER:
      return (
        <GameOverScreen
          result={gameResult}
          rankingRevision={rankingRevision}
          gameMode={gameMode}
          islandRegion={islandRegion}
          score={currentScore}
          onPlayAgain={actions.onPlayAgain}
          onGoHome={actions.onRestart}
          error={error}
          onDismissError={actions.onDismissError}
          notice={notice}
          onDismissNotice={actions.onDismissNotice}
          darkMode={settings.darkMode}
          isPreparingGame={isPreparingGame}
          isSavingScore={isSavingScore}
        />
      );
    case GameState.RULES:
      return <RulesScreen onBack={actions.onBackFromRules} darkMode={settings.darkMode} />;
    case GameState.MY_PAGE:
      return (
        <MyPageScreen
          onBack={actions.onBackFromMyPage}
          onNameChanged={actions.onNameChanged}
          onShowSettings={actions.onShowSettings}
          onShowPrivacyPolicy={actions.onShowPrivacyPolicy}
          onShowTermsOfService={actions.onShowTermsOfService}
          onDeleteData={actions.onDeleteData}
          darkMode={settings.darkMode}
        />
      );
    case GameState.SETTINGS:
      return settingsReady
        ? <SettingsScreen onBack={actions.onBackFromSettings} onSettingsChanged={actions.onSettingsChanged} settings={settings} />
        : <AppLoadingFallback darkMode={settings.darkMode} />;
    case GameState.PRIVACY_POLICY:
      return <PrivacyPolicyScreen onBack={actions.onBackFromPrivacyPolicy} darkMode={settings.darkMode} />;
    case GameState.TERMS_OF_SERVICE:
      return <TermsOfServiceScreen onBack={actions.onBackFromTermsOfService} darkMode={settings.darkMode} />;
    case GameState.START:
    default:
      return (
        <>
          <StartScreen
            onStart={actions.onGameStart}
            rankingRevision={rankingRevision}
            settingsReady={settingsReady}
            onShowRules={actions.onShowRules}
            onShowMyPage={actions.onShowMyPage}
            savedPlayerName={playerName}
            initialMode={gameMode}
            initialIslandRegion={islandRegion}
            error={error}
            onDismissError={actions.onDismissError}
            notice={notice}
            onDismissNotice={actions.onDismissNotice}
            darkMode={settings.darkMode}
            isPreparingGame={isPreparingGame}
            onlineRankingsEnabled={settings.onlineRankingsEnabled}
          />
        </>
      );
  }
};

export default AppScreenRouter;
