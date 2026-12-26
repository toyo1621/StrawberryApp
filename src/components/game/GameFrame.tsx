import React, { type ReactNode, useSyncExternalStore } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FONT_WEIGHT_BOLD, FONT_WEIGHT_SEMIBOLD, MARU_GOTHIC_FONT } from '../../constants/fonts';
import { GAME_MODE_CONFIG } from '../../gameConfig';
import { GAMEPLAY_RULES, ticksToSeconds } from '../../gameRules';
import type { TimerDisplay } from '../../domain/gameTimer';
import { getTheme } from '../../theme';
import { GameMode } from '../../types';
import { useShortGameViewport } from '../GameViewport';
import { useScreenEntry } from '../ui/ScreenHeading';

type GameFrameProps = {
  mode: GameMode;
  score: number;
  timer: TimerDisplay;
  darkMode: boolean;
  onBackToHome?: () => void;
  context?: ReactNode;
  fever?: boolean;
  children: ReactNode;
};

type ControlsProps = Omit<GameFrameProps, 'context' | 'children'>;

const GameControls = ({ mode, score, timer, darkMode, onBackToHome, fever }: ControlsProps) => {
  const theme = getTheme(darkMode);
  const shortScreen = useShortGameViewport();
  const config = GAME_MODE_CONFIG[mode];
  const accent = darkMode ? config.accentDark : config.accent;
  const { initialTimeTicks, dangerThresholdTicks } = GAMEPLAY_RULES[mode];
  const timeLeft = useSyncExternalStore(timer.subscribe, timer.read);
  const displayTime = ticksToSeconds(timeLeft).toFixed(1);
  const cappedTimeTicks = Math.min(timeLeft, initialTimeTicks);
  const progress = Math.max(0, Math.min(100, (timeLeft / initialTimeTicks) * 100));
  const lowTime = timeLeft <= dangerThresholdTicks;
  const progressColor = fever ? (darkMode ? '#facc15' : '#854d0e') : lowTime ? theme.danger : accent;
  return (
    <>
      <View style={shortScreen && styles.controlsShort}>
        {onBackToHome && (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="ゲームをやめてホームに戻る"
            onPress={onBackToHome}
            style={[
              styles.homeButton,
              shortScreen && styles.homeButtonShort,
              { backgroundColor: config.tint, borderColor: config.accent },
              darkMode && { backgroundColor: config.tintDark, borderColor: config.accentDark },
            ]}
          >
            <Text style={[styles.homeButtonText, { color: accent }]}>
              {shortScreen ? 'やめる' : 'ゲームをやめる'}
            </Text>
          </TouchableOpacity>
        )}
        <View style={[styles.header, shortScreen && styles.headerShort]}>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.statText, shortScreen && styles.statTextShort, { color: accent }]}
          >
            スコア: {score}
          </Text>
          <Text accessibilityLabel={`残り時間${displayTime}秒`} style={[styles.statText, shortScreen && styles.statTextShort, { color: lowTime ? theme.danger : theme.text }]}>時間: {displayTime}</Text>
        </View>
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.timeWarning}>
        {lowTime && timeLeft > 0 ? `残り${ticksToSeconds(dangerThresholdTicks)}秒以下` : ''}
      </Text>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="残り時間"
        aria-valuemin={0}
        aria-valuemax={ticksToSeconds(initialTimeTicks)}
        aria-valuenow={ticksToSeconds(cappedTimeTicks)}
        aria-valuetext={`残り${displayTime}秒`}
        accessibilityValue={{
          min: 0,
          max: ticksToSeconds(initialTimeTicks),
          now: ticksToSeconds(cappedTimeTicks),
          text: `残り${displayTime}秒`,
        }}
        style={[styles.timeBarContainer, shortScreen && styles.timeBarContainerShort, { backgroundColor: darkMode ? theme.input : theme.border }]}
      >
        <View style={[styles.timeBar, { backgroundColor: progressColor, width: `${progress}%` }]} />
      </View>
    </>
  );
};

const GameFrame: React.FC<GameFrameProps> = ({ children, context, ...controls }) => {
  const theme = getTheme(controls.darkMode);
  const shortScreen = useShortGameViewport();
  const config = GAME_MODE_CONFIG[controls.mode];
  const entryRef = useScreenEntry<View>();

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={[styles.scrollContent, shortScreen && styles.scrollContentShort]}>
      <View
        ref={entryRef}
        role={Platform.OS === 'web' ? 'region' : undefined}
        aria-label={Platform.OS === 'web' ? `${config.shortLabel}モードのプレイ画面` : undefined}
        tabIndex={Platform.OS === 'web' ? -1 : undefined}
        style={[styles.container, shortScreen && styles.containerShort, { backgroundColor: theme.surface, borderColor: theme.border }]}
      >
        <GameControls {...controls} />
        {context}
        {children}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  timeWarning: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  scroll: { flex: 1 },
  scrollContent: { flexGrow: 1, padding: 12 },
  scrollContentShort: { padding: 8 },
  container: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 5,
    padding: 24,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  containerShort: { padding: 12 },
  controlsShort: { flexDirection: 'row-reverse', alignItems: 'center', gap: 12, marginBottom: 8 },
  homeButton: {
    alignSelf: 'flex-end',
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 6,
    marginBottom: 4,
    borderWidth: 1,
    justifyContent: 'center',
  },
  homeButtonShort: { marginBottom: 0, paddingHorizontal: 8, alignSelf: 'center' },
  homeButtonText: {
    fontSize: 14,
    fontWeight: FONT_WEIGHT_SEMIBOLD,
    fontFamily: MARU_GOTHIC_FONT,
  },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 12,
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  headerShort: { marginBottom: 0, flex: 1, justifyContent: 'flex-start' },
  statText: {
    fontVariant: ['tabular-nums'],
    fontSize: 24,
    fontWeight: FONT_WEIGHT_BOLD,
    fontFamily: MARU_GOTHIC_FONT,
  },
  statTextShort: { fontSize: 18 },
  timeBarContainer: {
    width: '100%',
    borderRadius: 999,
    height: 16,
    marginBottom: 24,
    overflow: 'hidden',
  },
  timeBarContainerShort: { marginBottom: 12 },
  timeBar: {
    height: '100%',
    borderRadius: 999,
  },
});

export default GameFrame;
