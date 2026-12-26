import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';
import { COLORS } from '../constants';
import { Color, GameMode } from '../types';
import { MARU_GOTHIC_FONT, FONT_WEIGHT_BOLD, FONT_WEIGHT_SEMIBOLD } from '../constants/fonts';
import { createColorRound } from '../domain/game';
import { GAMEPLAY_RULES } from '../gameRules';
import { useAnswerCooldown } from '../hooks/useAnswerCooldown';
import { useGameScore } from '../hooks/useGameScore';
import { useGameTimer } from '../hooks/useGameTimer';
import AnswerFeedback from './game/AnswerFeedback';
import GameFrame from './game/GameFrame';
import { useShortGameViewport } from './GameViewport';

const RULES = GAMEPLAY_RULES[GameMode.COLOR];

interface ColorGameScreenProps {
  onGameOver: (score: number, endedAt?: number) => void;
  onTimerStart: (startedAt: number) => void;
  hapticsEnabled?: boolean;
  darkMode?: boolean;
  onBackToHome?: () => void;
}

const ColorGameScreen: React.FC<ColorGameScreenProps> = ({ onGameOver, onTimerStart, hapticsEnabled = true, darkMode = false, onBackToHome }) => {
  const { score, scoreRef, addPoints } = useGameScore();
  const [colors, setColors] = useState<Color[]>([]);
  const [correctColorIndex, setCorrectColorIndex] = useState(-1);
  const [targetColorName, setTargetColorName] = useState('');
  const [targetColorDescription, setTargetColorDescription] = useState('');
  const [feedback, setFeedback] = useState<{ index: number; type: 'correct' | 'incorrect' } | null>(null);
  const [encouragementMessage, setEncouragementMessage] = useState<string>('');

  const handleTimeExpired = useCallback((endedAt: number) => onGameOver(scoreRef.current, endedAt), [onGameOver, scoreRef]);
  const { adjustTime, isPlaying, gameEnded, gameEndedRef, timeLeft } = useGameTimer({
    initialTicks: RULES.initialTimeTicks,
    maximumDurationTicks: RULES.maxSessionTicks,
    onExpire: handleTimeExpired,
    onStart: onTimerStart,
  });
  const { canAnswer, tryAnswer, afterFeedback } = useAnswerCooldown(isPlaying, gameEnded, Boolean(feedback));

  // 応援の言葉リスト（色モード用）
  const encouragementMessages = [
    'ナイス色',
    'いい色',
    '色つめ！',
    '色彩検定',
    'よっ色マスター',
    '色はいいぞ',
    'カラフル',
    '色彩豊か',
  ];

  const generateNewColors = useCallback(() => {
    if (gameEndedRef.current) {return;}
    
    setFeedback(null);
    setEncouragementMessage(''); // 応援メッセージをリセット
    
    const round = createColorRound(COLORS);
    setColors(round.choices);
    setCorrectColorIndex(round.correctIndex);
    setTargetColorName(round.target.name);
    setTargetColorDescription(round.target.description);
  }, [gameEndedRef]);

  useEffect(() => {
    generateNewColors();
  }, [generateNewColors]);

  const handleChoice = (index: number) => {
    if (!tryAnswer()) {return;}

    const isCorrect = index === correctColorIndex;

    if (isCorrect) {
      addPoints(RULES.regularPoints);
      adjustTime(RULES.regularTimeBonusTicks);
      setFeedback({ index, type: 'correct' });
      // 応援メッセージをランダムに選択
      const randomMessage = encouragementMessages[Math.floor(Math.random() * encouragementMessages.length)];
      setEncouragementMessage(randomMessage);
      // ハプティックフィードバック（正解）
      if (hapticsEnabled) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      }
    } else {
      adjustTime(-RULES.penaltyTicks);
      setFeedback({ index, type: 'incorrect' });
      // ハプティックフィードバック（不正解）
      if (hapticsEnabled) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      }
    }
    
    afterFeedback(generateNewColors);
  };

  const shortScreen = useShortGameViewport();
  return (
    <GameFrame
      mode={GameMode.COLOR}
      score={score}
      timeLeft={timeLeft}
      initialTimeTicks={RULES.initialTimeTicks}
      dangerThresholdTicks={RULES.dangerThresholdTicks}
      darkMode={darkMode}
      onBackToHome={onBackToHome}
    >
      <View style={[styles.gameArea, shortScreen && styles.gameAreaShort]}>
        <View
          aria-live="polite"
          role="status"
          style={[styles.questionContainer, shortScreen && styles.questionContainerShort]}
        >
          <Text style={[styles.colorNameText, shortScreen && styles.colorNameTextShort, darkMode && styles.colorNameTextDark]}>{targetColorName}</Text>
          <Text style={[styles.descriptionText, darkMode && styles.descriptionTextDark]}>{targetColorDescription}</Text>
        </View>
        <View style={styles.choicesContainer}>
          {colors.map((color, index) => (
            <TouchableOpacity
              key={index}
              accessibilityRole="button"
              accessibilityLabel={`選択肢${index + 1}、マンセル値${color.munsell}、カラーコード${color.hex}`}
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
              <View testID="color-swatch" accessible={false} style={[styles.colorBox, shortScreen && styles.colorBoxShort, darkMode && styles.colorBoxDark, { backgroundColor: color.hex }]} />
              <Text style={[styles.munsellText, darkMode && styles.munsellTextDark]}>{color.munsell} / {color.hex}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <AnswerFeedback
          mode={GameMode.COLOR}
          feedbackType={feedback?.type ?? null}
          encouragementMessage={encouragementMessage}
          penaltyTicks={RULES.penaltyTicks}
          darkMode={darkMode}
        />
      </View>
    </GameFrame>
  );
};

const styles = StyleSheet.create({
  gameArea: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 300,
  },
  gameAreaShort: { minHeight: 0 },
  questionContainer: {
    alignItems: 'center',
    marginBottom: 32,
    paddingHorizontal: 16,
  },
  questionContainerShort: { marginBottom: 8 },
  choicesContainer: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '100%',
    maxWidth: 384,
    gap: 16,
  },
  choiceButton: {
    flex: 1,
    backgroundColor: '#faf5ff',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    borderWidth: 2,
    borderColor: '#e5e7eb',
    minHeight: 200,
  },
  choiceButtonShort: { minHeight: 0, padding: 8 },
  choiceButtonInactive: {
    opacity: 0.5,
  },
  colorBox: {
    width: '100%',
    height: 120,
    borderRadius: 8,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#6b7280',
  },
  colorBoxShort: { height: 72, marginBottom: 6 },
  colorBoxDark: { borderColor: '#e5e7eb' },
  munsellText: {
    fontSize: 14,
    fontWeight: FONT_WEIGHT_SEMIBOLD,
    color: '#6b7280',
    fontFamily: MARU_GOTHIC_FONT,
  },
  colorNameText: {
    fontSize: 20,
    fontWeight: FONT_WEIGHT_BOLD,
    color: '#374151',
    fontFamily: MARU_GOTHIC_FONT,
    marginBottom: 12,
    textAlign: 'center',
  },
  colorNameTextShort: { marginBottom: 4 },
  descriptionText: {
    fontSize: 13,
    color: '#6b7280',
    fontFamily: MARU_GOTHIC_FONT,
    textAlign: 'center',
    lineHeight: 20,
  },
  choiceButtonDark: {
    backgroundColor: '#374151',
    borderColor: '#4b5563',
  },
  munsellTextDark: {
    color: '#d1d5db',
  },
  colorNameTextDark: {
    color: '#f9fafb',
  },
  descriptionTextDark: {
    color: '#d1d5db',
  },
});

export default ColorGameScreen;
