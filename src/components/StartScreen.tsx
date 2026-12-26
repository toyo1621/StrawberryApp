import React, { useEffect, useRef, useState } from 'react';
import {
  ScrollView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { FONT_WEIGHT_BOLD, FONT_WEIGHT_SEMIBOLD, MARU_GOTHIC_FONT } from '../constants/fonts';
import {
  getPlayerNameValidationError,
  normalizePlayerName,
} from '../domain/rankings';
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
import { isRankingModerationError } from '../services/rankingsApiClient';
import { useGameViewport } from './GameViewport';
import { observePlayerDataDeletion } from '../services/playerDataRevision';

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

const getNamePrivacy = (settingsReady: boolean, onlineRankingsEnabled: boolean) => {
  if (!settingsReady) {return { hint: '12文字までの名前です', description: '12文字以内で入力してください。' };}
  if (!onlineRankingsEnabled) {return { hint: '端末で使う12文字までの名前です', description: 'このプレイの名前は公開されません。' };}
  return { hint: 'ランキング参加時に公開する12文字までの名前です', description: 'ランキング参加時に名前が公開されます。' };
};

const getShortStyles = (short: boolean) => short ? {
  scrollContent: styles.scrollContentShort,
  surface: styles.surfaceShort,
  brandName: styles.brandNameShort,
  title: styles.titleShort,
  description: styles.descriptionShort,
  inputHint: styles.inputHintShort,
  startButton: styles.startButtonShort,
} : {};

const isCompactViewport = (width: number, height: number) => height <= 430 || (width <= 360 && height <= 650);

const StartHeader = ({ mode, accent, muted, short }: { mode: GameMode; accent: string; muted: string; short: boolean }) => {
  const config = GAME_MODE_CONFIG[mode];
  const shortStyles = getShortStyles(short);
  return (
    <View style={styles.header}>
      <Text style={[styles.brandName, shortStyles.brandName, { color: muted }]}>{APP_NAME}</Text>
      {!short && <Text accessible={false} style={styles.heroEmoji}>{config.emoji}</Text>}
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
  const [name, setName] = useState(savedPlayerName);
  const nameEdited = useRef(false);
  const [inputError, setInputError] = useState('');
  const [selectedMode, setSelectedMode] = useState(initialMode);
  const [selectedIslandRegion, setSelectedIslandRegion] = useState(initialIslandRegion);
  const [selectedPeriod, setSelectedPeriod] = useState(RankingPeriod.ALL);
  const { height: viewportHeight, width: viewportWidth } = useGameViewport();
  const shortViewport = viewportHeight <= 430;
  const compactViewport = isCompactViewport(viewportWidth, viewportHeight);
  const shortStyles = getShortStyles(shortViewport);
  const theme = getTheme(darkMode);
  const config = GAME_MODE_CONFIG[selectedMode];
  const accent = darkMode ? config.accentDark : config.accent;
  const actionAccent = config.accent;
  const islandRegionLabel = getIslandRegionLabel(selectedIslandRegion);
  const namePrivacy = getNamePrivacy(settingsReady, onlineRankingsEnabled);
  const leaderboard = useLeaderboard(
    selectedMode, selectedMode === GameMode.ISLAND ? selectedIslandRegion : IslandRegion.ALL,
    selectedPeriod, rankingRevision,
  );

  useEffect(() => {
    if (!nameEdited.current) {
      setName(savedPlayerName);
    }
  }, [savedPlayerName]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {return undefined;}
    return observePlayerDataDeletion(() => {nameEdited.current = false; setName('');});
  }, []);

  const handleSubmit = async () => {
    if (!settingsReady || isPreparingGame) {return;}
    const normalizedName = normalizePlayerName(name);
    const validationError = getPlayerNameValidationError(normalizedName);
    if (validationError) {
      setInputError(validationError);
      return;
    }

    setInputError('');
    try {
      await onStart(normalizedName, selectedMode, selectedIslandRegion);
    } catch (startError) {
      setInputError(isRankingModerationError(startError) ? startError.message
        : 'プレイヤー名を端末に保存できませんでした。空き容量とブラウザ設定を確認してください。');
    }
  };

  return (
    <ScrollView
      style={[styles.scrollView, { backgroundColor: theme.background }]}
      contentContainerStyle={[styles.scrollContent, compactViewport && styles.scrollContentCompact, shortStyles.scrollContent]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={[
        styles.surface,
        compactViewport && styles.surfaceCompact,
        shortStyles.surface,
        { backgroundColor: theme.surface, borderColor: theme.border },
      ]}>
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

        <View style={styles.startSection}>
          {!onlineRankingsEnabled && (
            <StatusBanner
              message="オンラインランキングはオフです。スコアはこの端末だけに保存されます。"
              tone="info"
              darkMode={darkMode}
            />
          )}
          <Text style={[styles.inputLabel, { color: theme.text }]}>プレイヤー名</Text>
          <TextInput
            value={name}
            editable={!isPreparingGame}
            onChangeText={(value) => {
              nameEdited.current = true;
              setName(value);
              if (inputError) {setInputError('');}
            }}
            onSubmitEditing={handleSubmit}
            accessibilityLabel="プレイヤー名"
            accessibilityHint={namePrivacy.hint}
            accessibilityValue={inputError ? { text: `入力エラー: ${inputError}` } : undefined}
            {...(Platform.OS === 'web' ? { 'aria-describedby': 'start-name-description', 'aria-invalid': Boolean(inputError) } : {})}
            autoCapitalize="none"
            autoCorrect={false}
            enterKeyHint="go"
            placeholder="名前を入力"
            placeholderTextColor={theme.textMuted}
            returnKeyType="go"
            style={[
              styles.input,
              {
                backgroundColor: theme.input,
                borderColor: inputError ? theme.danger : theme.border,
                color: theme.text,
              },
            ]}
          />
          {inputError ? (
            <Text nativeID="start-name-description" accessibilityLiveRegion="assertive" style={[styles.inputError, { color: theme.danger }]}>
              {inputError}
            </Text>
          ) : (
            <Text nativeID="start-name-description" style={[styles.inputHint, shortStyles.inputHint, { color: theme.textMuted }]}>
              {namePrivacy.description}
            </Text>
          )}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${config.shortLabel}モードでゲームを開始`}
            accessibilityState={{ disabled: !settingsReady || isPreparingGame, busy: isPreparingGame }}
            disabled={!settingsReady || isPreparingGame}
            onPress={handleSubmit}
            style={[styles.startButton, shortStyles.startButton,
              { backgroundColor: actionAccent, opacity: isPreparingGame ? 0.65 : 1 }]}
          >
            <Text style={styles.startButtonText}>{isPreparingGame ? '準備中...' : 'ゲーム開始'}</Text>
          </TouchableOpacity>
        </View>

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

        <View style={styles.rankingSection}>
          <View style={styles.sectionHeader}>
            <View>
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
  scrollContentCompact: {
    paddingVertical: 8,
  },
  scrollContentShort: { paddingVertical: 4 },
  surface: {
    width: '100%',
    maxWidth: 560,
    borderWidth: 1,
    borderRadius: 8,
    padding: 20,
    gap: 20,
  },
  surfaceCompact: {
    padding: 14,
    gap: 14,
  },
  surfaceShort: { padding: 8, gap: 8 },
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
  rankingSection: { width: '100%', gap: 12 },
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
  startSection: { width: '100%', gap: 6 },
  inputLabel: {
    marginTop: 4,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 15,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  input: {
    width: '100%',
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 16,
  },
  inputError: {
    marginTop: 6,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: FONT_WEIGHT_SEMIBOLD,
  },
  inputHint: {
    marginTop: 6,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 13,
    lineHeight: 18,
  },
  inputHintShort: { marginTop: 0 },
  startButton: {
    width: '100%',
    minHeight: 52,
    marginTop: 14,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startButtonShort: { minHeight: 44, marginTop: 0 },
  startButtonText: {
    color: '#ffffff',
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 18,
    fontWeight: FONT_WEIGHT_BOLD,
  },
});

export default StartScreen;
