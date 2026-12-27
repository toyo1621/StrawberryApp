import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FONT_WEIGHT_BOLD, MARU_GOTHIC_FONT } from '../constants/fonts';
import PlayLayout from './PlayLayout';
import StartForm from './StartForm';
import { getIslandRegionLabel } from '../domain/islandRegions';
import { APP_NAME, GAME_MODE_CONFIG } from '../gameConfig';
import { getTheme } from '../theme';
import { GameMode, IslandRegion, RankingPeriod } from '../types';
import IslandRegionSelector from './game/IslandRegionSelector';
import ModeSelector from './game/ModeSelector';
import PeriodTabs from './ranking/PeriodTabs';
import RankingList from './ranking/RankingList';
import StatusBanner from './ui/StatusBanner';
import ScreenHeading from './ui/ScreenHeading';
import { useLeaderboard } from '../hooks/useLeaderboard';
import LeaderboardStatus from './ranking/LeaderboardStatus';
import { useGameViewport } from './GameViewport';

type StartScreenProps = {
  onStart: (name: string, mode: GameMode, islandRegion: IslandRegion) => void | Promise<void>;
  rankingRevision: number;
  settingsReady: boolean;
  onShowRules: () => void;
  onShowMyPage: () => void;
  savedPlayerName: string;
  initialMode: GameMode;
  initialIslandRegion: IslandRegion;
  error: string | null;
  onDismissError: () => void;
  notice: string | null;
  onDismissNotice: () => void;
  darkMode: boolean;
  isPreparingGame: boolean;
  onlineRankingsEnabled: boolean;
};

const getShortStyles = (short: boolean) => short ? {
  brandName: styles.brandNameShort,
  title: styles.titleShort,
  description: styles.descriptionShort,
} : {};

const StartHeader = ({ mode, accent, muted, short }: { mode: GameMode; accent: string; muted: string; short: boolean }) => {
  const config = GAME_MODE_CONFIG[mode];
  const shortStyles = getShortStyles(short);
  return (
    <View style={styles.header}>
      <Text style={[styles.brandName, shortStyles.brandName, { color: muted }]}>{APP_NAME}</Text>
      {!short && <Text accessible={false} aria-hidden style={styles.heroEmoji}>{config.emoji}</Text>}
      <ScreenHeading style={[styles.title, shortStyles.title, { color: accent }]}>{config.title}</ScreenHeading>
      <Text style={[styles.description, shortStyles.description, { color: muted }]}>{config.description}</Text>
    </View>
  );
};

const StartScreen: React.FC<StartScreenProps> = ({
  onStart,
  rankingRevision,
  settingsReady,
  onShowRules,
  onShowMyPage,
  savedPlayerName,
  initialMode,
  initialIslandRegion,
  error,
  onDismissError,
  notice,
  onDismissNotice,
  darkMode,
  isPreparingGame,
  onlineRankingsEnabled,
}) => {
  const [selectedMode, setSelectedMode] = useState(initialMode);
  const [selectedIslandRegion, setSelectedIslandRegion] = useState(initialIslandRegion);
  const [selectedPeriod, setSelectedPeriod] = useState(RankingPeriod.ALL);
  const { height: viewportHeight, width: viewportWidth } = useGameViewport();
  const shortViewport = viewportHeight <= 430 || (viewportWidth < 480 && viewportHeight <= 740);
  const theme = getTheme(darkMode);
  const config = GAME_MODE_CONFIG[selectedMode];
  const accent = darkMode ? config.accentDark : config.accent;
  const actionAccent = config.accent;
  const islandRegionLabel = getIslandRegionLabel(selectedIslandRegion);
  const leaderboard = useLeaderboard(
    selectedMode, selectedMode === GameMode.ISLAND ? selectedIslandRegion : IslandRegion.ALL,
    selectedPeriod, rankingRevision,
  );

  return (
    <PlayLayout
      darkMode={darkMode}
      ranking={
        <>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionName}>
              <Text accessibilityRole="header" aria-level={2} style={[styles.sectionTitle, { color: theme.text }]}>
                {selectedMode === GameMode.ISLAND ? `${islandRegionLabel}ランキング` : 'ランキング'}
              </Text>
              <Text style={[styles.sectionCaption, { color: theme.textMuted }]}>
                {config.shortLabel}モード{selectedMode === GameMode.ISLAND ? `・${islandRegionLabel}` : ''}
              </Text>
            </View>
            <Text style={[styles.rankingMark, { color: accent }]}>{config.rankingTitle}</Text>
          </View>
          <PeriodTabs
            value={selectedPeriod}
            onChange={setSelectedPeriod}
            accent={actionAccent}
            darkMode={darkMode}
          />
          <RankingList
            entries={leaderboard.entries}
            unit={config.unit}
            accent={accent}
            loading={leaderboard.isLoading}
            showEmptyMessage={leaderboard.state === 'current'}
            darkMode={darkMode}
          />
          <LeaderboardStatus leaderboard={leaderboard} darkMode={darkMode} />
        </>
      }
    >
      <StartHeader mode={selectedMode} accent={accent} muted={theme.textMuted} short={shortViewport} />

      <ModeSelector value={selectedMode} onChange={setSelectedMode} darkMode={darkMode} disabled={isPreparingGame} />

      {selectedMode === GameMode.ISLAND && (
        <IslandRegionSelector
          disabled={isPreparingGame}
          value={selectedIslandRegion}
          onChange={setSelectedIslandRegion}
          darkMode={darkMode}
        />
      )}

      <StartForm
        onStart={onStart}
        selectedMode={selectedMode}
        selectedIslandRegion={selectedIslandRegion}
        savedPlayerName={savedPlayerName}
        settingsReady={settingsReady}
        onlineRankingsEnabled={onlineRankingsEnabled}
        isPreparingGame={isPreparingGame}
        darkMode={darkMode}
        short={shortViewport}
      />

      <View style={styles.actionRow}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="ゲームルールを開く"
          disabled={isPreparingGame}
          onPress={onShowRules}
          style={[styles.secondaryButton, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
        >
          <Text style={[styles.secondaryButtonText, { color: theme.text }]}>ルール</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="マイページを開く"
          disabled={isPreparingGame}
          onPress={onShowMyPage}
          style={[styles.secondaryButton, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
        >
          <Text style={[styles.secondaryButtonText, { color: theme.text }]}>マイページ</Text>
        </TouchableOpacity>
      </View>

      {notice && (
        <StatusBanner
          message={notice}
          tone="success"
          onDismiss={onDismissNotice}
          darkMode={darkMode}
        />
      )}
      {error && (
        <StatusBanner message={error} onDismiss={onDismissError} darkMode={darkMode} />
      )}
    </PlayLayout>
  );
};

const styles = StyleSheet.create({
  header: { alignItems: 'center' },
  brandName: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  heroEmoji: { fontSize: 44, lineHeight: 52 },
  brandNameShort: { fontSize: 13, lineHeight: 18 },
  title: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 32,
    lineHeight: 40,
    fontWeight: FONT_WEIGHT_BOLD,
    textAlign: 'center',
  },
  description: {
    marginTop: 4,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  titleShort: { fontSize: 22, lineHeight: 28 },
  descriptionShort: { marginTop: 0, fontSize: 13, lineHeight: 18 },
  actionRow: { flexDirection: 'row', gap: 10 },
  secondaryButton: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 14,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  sectionName: { flex: 1, minWidth: 0 },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  sectionTitle: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  sectionCaption: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 13,
    lineHeight: 18,
  },
  rankingMark: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT_BOLD,
  },
});

export default StartScreen;
