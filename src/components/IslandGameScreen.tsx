import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { GameMode, Island, IslandRegion } from '../types';
import { islandAssets } from '../assets/islandAssets';
import { MARU_GOTHIC_FONT, FONT_WEIGHT_BOLD } from '../constants/fonts';
import { createIslandRound, getIslandsForRegion, islandLabel, type IslandRound } from '../domain/islands';
import { getIslandRegionLabel } from '../domain/islandRegions';
import { GAMEPLAY_RULES } from '../gameRules';
import { useAnswerCooldown } from '../hooks/useAnswerCooldown';
import { useGameScore } from '../hooks/useGameScore';
import { useGameTimer } from '../hooks/useGameTimer';
import AnswerFeedback from './game/AnswerFeedback';
import GameFrame from './game/GameFrame';
import { useShortGameViewport } from './GameViewport';
import { getTheme } from '../theme';

const RULES = GAMEPLAY_RULES[GameMode.ISLAND];
const IMAGE_TIMEOUT_MS = 10_000;

interface IslandGameScreenProps {
  onGameOver: (score: number, endedAt?: number) => void;
  onTimerStart: (startedAt: number) => void;
  region?: IslandRegion;
  hapticsEnabled?: boolean;
  darkMode?: boolean;
  onBackToHome?: () => void;
}

type PictureRound = IslandRound & { golden: boolean; loadId: number; loaded: string[]; failed: boolean };

const makeQuestion = (pool: readonly Island[], loadId: number): PictureRound => ({
  ...createIslandRound(pool),
  golden: Math.random() < RULES.golden.chance,
  loadId,
  loaded: [],
  failed: false,
});

const IslandGameScreen: React.FC<IslandGameScreenProps> = ({
  onGameOver,
  onTimerStart,
  region = IslandRegion.ALL,
  hapticsEnabled = true,
  darkMode = false,
  onBackToHome,
}) => {
  const { score, scoreRef, addPoints } = useGameScore();
  const islandPool = useMemo(() => getIslandsForRegion(region), [region]);
  const [round, setRound] = useState(() => makeQuestion(islandPool, 0));
  const [started, setStarted] = useState(false);
  const [feedback, setFeedback] = useState<IslandFeedback>(null);
  const [encouragementMessage, setEncouragementMessage] = useState<string>('');
  const regionLabel = getIslandRegionLabel(region);
  const { correctIndex: correctIslandIndex, golden: isGoldenIsland } = round;
  const ready = !round.failed && round.loaded.length === round.choices.length;

  const handleTimeExpired = useCallback((endedAt: number) => onGameOver(scoreRef.current, endedAt), [onGameOver, scoreRef]);
  const { adjustTime, isPlaying, gameEnded, gameEndedRef, timeLeft } = useGameTimer({
    initialTicks: RULES.initialTimeTicks,
    maximumDurationTicks: RULES.maxSessionTicks,
    onExpire: handleTimeExpired,
    ready: started,
    waitingForImages: !ready,
    onStart: onTimerStart,
  });
  const { canAnswer, tryAnswer, afterFeedback } = useAnswerCooldown(isPlaying, gameEnded, Boolean(feedback), started && ready);

  useEffect(() => {
    if (ready) {setStarted(true);}
  }, [ready]);

  useEffect(() => {
    if (ready || round.failed) {return undefined;}
    const loadId = round.loadId;
    const timeout = setTimeout(() => {
      setRound((previous) => previous.loadId === loadId && previous.loaded.length !== previous.choices.length
        ? { ...previous, failed: true } : previous);
    }, IMAGE_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [ready, round.failed, round.loadId]);

  // 応援の言葉リスト（島モード用）
  const encouragementMessages = [
    'ナイス島',
    'いい島',
    '島来ちゃう？',
    '島にようこそ',
    'よっ島マスター',
    '島はいいぞ',
  ];

  const generateNewIslands = useCallback(() => {
    if (gameEndedRef.current) {return;}
    
    setFeedback(null);
    setEncouragementMessage(''); // 応援メッセージをリセット
    
    const next = makeQuestion(islandPool, 0);
    setRound((previous) => ({ ...next, loadId: previous.loadId + 1 }));
  }, [gameEndedRef, islandPool]);

  const updateImage = (loadId: number, islandId: string, failed: boolean) => {
    setRound((previous) => {
      if (previous.loadId !== loadId || previous.failed || previous.loaded.includes(islandId)) {return previous;}
      return failed ? { ...previous, failed: true } : { ...previous, loaded: [...previous.loaded, islandId] };
    });
  };

  const retryImages = () => setRound((previous) => ({
    ...previous, loadId: previous.loadId + 1, loaded: [], failed: false,
  }));

  const handleChoice = (index: number) => {
    if (!tryAnswer()) {return;}

    const isCorrect = index === correctIslandIndex;

    if (isCorrect) {
      let points: number = RULES.regularPoints;
      let bonusTicks: number = RULES.regularTimeBonusTicks;
      
      if (isGoldenIsland) {
        points = RULES.golden.points;
        bonusTicks += RULES.golden.timeBonusTicks;
      }
      addPoints(points);
      adjustTime(bonusTicks);
      setFeedback({ index, type: 'correct' });
      // 応援メッセージをランダムに選択
      const randomMessage = encouragementMessages[Math.floor(Math.random() * encouragementMessages.length)];
      setEncouragementMessage(randomMessage);
      // ハプティックフィードバック（正解）
      if (hapticsEnabled) {
        if (isGoldenIsland) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        } else {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        }
      }
    } else {
      adjustTime(-RULES.penaltyTicks);
      setFeedback({ index, type: 'incorrect' });
      // ハプティックフィードバック（不正解）
      if (hapticsEnabled) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      }
    }
    
    afterFeedback(generateNewIslands);
  };

  const shortScreen = useShortGameViewport();
  return (
    <GameFrame
      mode={GameMode.ISLAND}
      score={score}
      timeLeft={timeLeft}
      initialTimeTicks={RULES.initialTimeTicks}
      dangerThresholdTicks={RULES.dangerThresholdTicks}
      darkMode={darkMode}
      onBackToHome={onBackToHome}
      context={(
        <Text
          accessibilityLabel={`出題エリア、${regionLabel}、${islandPool.length}島`}
          style={[styles.regionLabel, shortScreen && styles.regionLabelShort, darkMode && styles.regionLabelDark]}
        >
          {regionLabel}・{islandPool.length}島
        </Text>
      )}
    >
      <IslandQuestion
        round={round} ready={ready} canAnswer={canAnswer} gameEnded={gameEnded} feedback={feedback}
        encouragementMessage={encouragementMessage} darkMode={darkMode} shortScreen={shortScreen}
        handleChoice={handleChoice} updateImage={updateImage} retryImages={retryImages}
      />
    </GameFrame>
  );
};

type IslandFeedback = { index: number; type: 'correct' | 'incorrect' } | null;
type IslandQuestionProps = {
  round: PictureRound;
  ready: boolean;
  canAnswer: boolean;
  gameEnded: boolean;
  feedback: IslandFeedback;
  encouragementMessage: string;
  darkMode: boolean;
  shortScreen: boolean;
  handleChoice: (index: number) => void;
  updateImage: (loadId: number, islandId: string, failed: boolean) => void;
  retryImages: () => void;
};

const IslandQuestion = ({
  round, ready, canAnswer, gameEnded, feedback, encouragementMessage, darkMode, shortScreen,
  handleChoice, updateImage, retryImages,
}: IslandQuestionProps) => {
  const { choices: islands, correctIndex: correctIslandIndex, targetIsland, golden: isGoldenIsland } = round;
  const theme = getTheme(darkMode);
  const showBonusLine = isGoldenIsland && !shortScreen;
  const compactBonus = isGoldenIsland && shortScreen;
  const questionSuffix = compactBonus ? '　+3点' : showBonusLine ? ' ✨' : '';
  const questionStyle = [styles.questionText, shortScreen && styles.questionTextShort, darkMode && styles.questionTextDark];

  return (
  <View style={[styles.gameArea, shortScreen && styles.gameAreaShort]}>
    <View
      aria-live="polite"
      role="status"
      style={[styles.questionContainer, shortScreen && styles.questionContainerShort]}
    >
      <Text style={questionStyle}>
        {showBonusLine ? '✨ ゴールデン' : ''}{islandLabel(targetIsland)}
      </Text>
      <Text style={questionStyle}>
        はどっち？{questionSuffix}
      </Text>
    </View>
    {showBonusLine && (
      <Text style={[styles.pointsText, darkMode && styles.pointsTextDark]}>
        🏆 3点ゲット！
      </Text>
    )}
    <View style={styles.choicesContainer}>
      {islands.map((island, index) => {
        // ゴールデン島の時、正解の島の画像をゴールデン色に変更
        const isGoldenIslandImage = isGoldenIsland && index === correctIslandIndex;
        const silhouette = `${islandLabel(island)}の島影`;

        return (
          <TouchableOpacity
            key={index}
            accessibilityRole="button"
            accessibilityLabel={`選択肢${index + 1}、${silhouette}`}
            accessibilityState={{ disabled: !canAnswer }}
            onPress={() => handleChoice(index)}
            disabled={!canAnswer}
            style={[
              styles.choiceButton,
              shortScreen && styles.choiceButtonShort,
              darkMode && styles.choiceButtonDark,
              feedback && feedback.index !== index && styles.choiceButtonInactive,
              gameEnded && styles.choiceButtonInactive,
            ]}
          >
            <Image
              key={round.loadId}
              accessible={false}
              alt={silhouette}
              accessibilityLabel={silhouette}
              source={islandAssets[island.file]}
              style={styles.choiceImage}
              contentFit="contain"
              tintColor={isGoldenIslandImage ? (darkMode ? '#fbbf24' : '#996000') : (darkMode ? undefined : '#08734f')}
              onLoad={() => updateImage(round.loadId, island.id, false)}
              onError={() => updateImage(round.loadId, island.id, true)}
            />
          </TouchableOpacity>
        );
      })}
    </View>
    {ready ? <AnswerFeedback
      mode={GameMode.ISLAND}
      feedbackType={feedback?.type ?? null}
      encouragementMessage={encouragementMessage}
      penaltyTicks={RULES.penaltyTicks}
      darkMode={darkMode}
    /> : (
      <View style={[styles.imageStatus, shortScreen && styles.imageStatusShort]}>
        <Text accessibilityLiveRegion="polite" style={{ color: round.failed ? theme.danger : theme.textMuted }}>
          {round.failed ? '島影を読み込めませんでした。' : '島影を読み込み中…'}
        </Text>
        {round.failed && (
          <TouchableOpacity accessibilityRole="button" onPress={retryImages}
            style={[styles.retry, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
            <Text style={{ color: theme.text }}>島影を再読み込み</Text>
          </TouchableOpacity>
        )}
      </View>
    )}
  </View>
  );
};

const styles = StyleSheet.create({
  regionLabel: {
    alignSelf: 'center',
    marginBottom: 10,
    color: '#2563eb',
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  regionLabelDark: {
    color: '#93c5fd',
  },
  regionLabelShort: { marginBottom: 4 },
  gameArea: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 300,
  },
  gameAreaShort: { minHeight: 0 },
  questionContainer: {
    alignItems: 'center',
    marginBottom: 32,
  },
  questionContainerShort: { marginBottom: 8 },
  questionText: {
    fontSize: 24,
    fontWeight: FONT_WEIGHT_BOLD,
    color: '#374151',
    textAlign: 'center',
    fontFamily: MARU_GOTHIC_FONT,
  },
  questionTextShort: { fontSize: 20, lineHeight: 26 },
  pointsText: {
    fontSize: 18,
    fontWeight: FONT_WEIGHT_BOLD,
    color: '#854d0e',
    marginBottom: 16,
    fontFamily: MARU_GOTHIC_FONT,
  },
  pointsTextDark: {
    color: '#fde047',
  },
  choicesContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    width: '100%',
    maxWidth: 384,
  },
  choiceButton: {
    width: '48%',
    maxWidth: 144,
    aspectRatio: 1,
    backgroundColor: '#eff6ff',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  choiceButtonShort: { maxWidth: 112, padding: 8 },
  choiceButtonInactive: {
    opacity: 0.5,
  },
  choiceImage: {
    width: '100%',
    height: '100%',
  },
  imageStatus: { alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: 16, minHeight: 44, width: '100%' },
  imageStatusShort: { marginTop: 8, minHeight: 24 },
  retry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, borderRadius: 6 },
  questionTextDark: {
    color: '#f9fafb',
  },
  choiceButtonDark: {
    backgroundColor: '#374151',
  },
});

export default IslandGameScreen;
