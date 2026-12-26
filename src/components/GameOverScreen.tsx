import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FONT_WEIGHT_BOLD, MARU_GOTHIC_FONT } from '../constants/fonts';
import { getIslandRegionLabel } from '../domain/islandRegions';
import { getRankingPositionByEntryId } from '../domain/rankings';
import { GAME_MODE_CONFIG } from '../gameConfig';
import type { GameResultOutcome } from '../services/gameResultService';
import { getTheme } from '../theme';
import { GameMode, IslandRegion, RankingPeriod } from '../types';
import PeriodTabs from './ranking/PeriodTabs';
import RankingList from './ranking/RankingList';
import StatusBanner from './ui/StatusBanner';
import ScreenHeading from './ui/ScreenHeading';
import { useLeaderboard } from '../hooks/useLeaderboard';
import LeaderboardStatus from './ranking/LeaderboardStatus';
import { useShortGameViewport } from './GameViewport';

type GameOverScreenProps = {
  result: GameResultOutcome | null;
  rankingRevision: number;
  gameMode: GameMode;
  islandRegion: IslandRegion;
  score: number;
  onPlayAgain: () => void;
  onGoHome: () => void;
  error?: string | null;
  onDismissError?: () => void;
  notice?: string | null;
  onDismissNotice?: () => void;
  darkMode?: boolean;
  isPreparingGame?: boolean;
  isSavingScore?: boolean;
};

const useResultLeaderboard = (
  gameMode: GameMode,
  rankingRegion: IslandRegion,
  isSavingScore: boolean,
  revision: number,
) => {
  const [selectedPeriod, changePeriod] = useState(RankingPeriod.ALL);
  const leaderboard = useLeaderboard(gameMode, rankingRegion, selectedPeriod, revision, {
    enabled: !isSavingScore, requireFresh: true,
  });
  return { ...leaderboard, selectedPeriod, changePeriod };
};

const resultLabel = (
  result: GameResultOutcome | null,
  isSavingScore: boolean,
  leaderboard: ReturnType<typeof useResultLeaderboard>,
  score: number,
): string => {
  if (isSavingScore) {return 'スコアを保存中';}
  if (result?.publication === 'local') {return result.publicationUnconfirmed ? '公開の成否は未確認' : '端末履歴のみ';}
  if (!result) {return score === 0 ? 'ランキング未送信' : '公開順位を確認できません';}
  const rank = leaderboard.state === 'current' ? getRankingPositionByEntryId(leaderboard.entries, result.entry.id) : null;
  if (result.publication === 'pending' && !rank) {return '送信待ちとして保存';}
  if (leaderboard.isLoading) {return 'ランキングを読み込み中';}
  if (leaderboard.state !== 'current') {return '公開順位を確認できません';}
  if (!rank && result.publication === 'published') {
    const best = leaderboard.entries.find((entry) => entry.isCurrentPlayer);
    const bestRank = getRankingPositionByEntryId(leaderboard.entries, best?.id ?? null);
    if (bestRank) {return `${leaderboard.selectedPeriod === RankingPeriod.ALL ? '自己最高' : '選択期間の自己最高'} ${bestRank}位`;}
  }
  return rank ? `${leaderboard.selectedPeriod === RankingPeriod.ALL ? '全体' : '選択期間'} ${rank}位` : '上位30位に未掲載';
};

const GameOverScreen: React.FC<GameOverScreenProps> = ({
  result, rankingRevision, gameMode, islandRegion, score, onPlayAgain, onGoHome, error, onDismissError,
  notice, onDismissNotice, darkMode = false, isPreparingGame = false, isSavingScore = false,
}) => {
  const layout = useShortGameViewport() ? shortLayout : standardLayout;
  const theme = getTheme(darkMode);
  const config = GAME_MODE_CONFIG[gameMode];
  const accent = darkMode ? config.accentDark : config.accent;
  const actionAccent = config.accent;
  const rankingRegion = gameMode === GameMode.ISLAND ? islandRegion : IslandRegion.ALL;
  const islandRegionLabel = getIslandRegionLabel(rankingRegion);
  const leaderboard = useResultLeaderboard(gameMode, rankingRegion, isSavingScore, rankingRevision);
  const { entries, isLoading, selectedPeriod, changePeriod } = leaderboard;
  const rankingResultLabel = resultLabel(result, isSavingScore, leaderboard, score);

  return (
    <ScrollView
      style={[styles.scrollView, { backgroundColor: theme.background }]}
      contentContainerStyle={[styles.scrollContent, layout.scrollContent]}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.surface, layout.surface, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.header}>
          <ScreenHeading style={[styles.title, { color: theme.text }]}>ゲーム終了</ScreenHeading>
          <Text style={[styles.modeLabel, { color: accent }]}>
            {config.emoji} {config.shortLabel}モード
            {gameMode === GameMode.ISLAND ? `・${islandRegionLabel}` : ''}
          </Text>
          <Text
            accessibilityLiveRegion="polite"
            accessibilityLabel={`今回のスコアは${score}${config.unit}です`}
            style={[styles.score, layout.score, { color: accent }]}
          >
            {score}<Text style={styles.scoreUnit}> {config.unit}</Text>
          </Text>
          <Text accessibilityLiveRegion="polite" style={[styles.resultText, { color: theme.textMuted }]}>{rankingResultLabel}</Text>
        </View>

        <View style={[styles.actions, layout.actions]}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${config.shortLabel}モードをもう一度遊ぶ`}
            accessibilityState={{ disabled: isPreparingGame || isSavingScore, busy: isPreparingGame }}
            disabled={isPreparingGame || isSavingScore}
            onPress={onPlayAgain}
            style={[styles.primaryButton, layout.action, { backgroundColor: actionAccent, opacity: isPreparingGame ? 0.65 : 1 }]}
          >
            <Text style={styles.primaryButtonText}>{isPreparingGame ? '準備中...' : 'もう一度遊ぶ'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="ホームに戻る"
            accessibilityState={{ disabled: isPreparingGame || isSavingScore }}
            disabled={isPreparingGame || isSavingScore}
            onPress={onGoHome}
            style={[styles.secondaryButton, layout.action, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}
          >
            <Text style={[styles.secondaryButtonText, { color: theme.text }]}>ホームに戻る</Text>
          </TouchableOpacity>
        </View>

        {error && <StatusBanner message={error} onDismiss={onDismissError} darkMode={darkMode} />}
        {notice && (
          <StatusBanner
            message={notice}
            tone="success"
            onDismiss={onDismissNotice}
            darkMode={darkMode}
          />
        )}
        <View style={styles.rankingSection}>
          <Text accessibilityRole="header" aria-level={2} style={[styles.sectionTitle, { color: theme.text }]}>
            {gameMode === GameMode.ISLAND ? `${islandRegionLabel}ランキング` : `${config.rankingTitle}ランキング`}
          </Text>
          <PeriodTabs
            value={selectedPeriod}
            onChange={changePeriod}
            accent={actionAccent}
            darkMode={darkMode}
          />
          <RankingList
            entries={entries}
            unit={config.unit}
            accent={accent}
            loading={isLoading}
            showEmptyMessage={leaderboard.state === 'current'}
            limit={30}
            highlightedEntryId={result?.publication === 'published' ? result.entry.id : null}
            darkMode={darkMode}
          />
          <LeaderboardStatus leaderboard={leaderboard} darkMode={darkMode} />
        </View>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 20,
  },
  surface: {
    width: '100%',
    maxWidth: 560,
    borderWidth: 1,
    borderRadius: 8,
    padding: 20,
    gap: 20,
  },
  header: { alignItems: 'center' },
  title: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 24,
    lineHeight: 32,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  modeLabel: {
    marginTop: 4,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  score: {
    marginTop: 8,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 52,
    lineHeight: 60,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  scoreUnit: { fontSize: 18, lineHeight: 24 },
  resultText: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 14,
    lineHeight: 20,
  },
  rankingSection: { width: '100%', gap: 12 },
  sectionTitle: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  actions: { width: '100%', gap: 10 },
  primaryButton: {
    minHeight: 52,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#ffffff',
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 17,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  secondaryButton: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 15,
    fontWeight: FONT_WEIGHT_BOLD,
  },
});

const shortLayout = StyleSheet.create({
  scrollContent: { paddingVertical: 8 },
  surface: { padding: 12, gap: 12 },
  score: { marginTop: 4, fontSize: 40, lineHeight: 48 },
  actions: { flexDirection: 'row' },
  action: { flex: 1 },
});
const standardLayout: Partial<typeof shortLayout> = {};

export default GameOverScreen;
