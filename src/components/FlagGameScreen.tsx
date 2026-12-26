import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';
import { COUNTRIES } from '../constants';
import { Country, GameMode } from '../types';
import { MARU_GOTHIC_FONT, FONT_WEIGHT_BOLD } from '../constants/fonts';
import { countryCodeToFlagEmoji, shuffle } from '../domain/game';
import { GAMEPLAY_RULES } from '../gameRules';
import { useAnswerCooldown } from '../hooks/useAnswerCooldown';
import { useGameScore } from '../hooks/useGameScore';
import { useGameTimer } from '../hooks/useGameTimer';
import AnswerFeedback from './game/AnswerFeedback';
import GameFrame from './game/GameFrame';
import { useShortGameViewport } from './GameViewport';

const RULES = GAMEPLAY_RULES[GameMode.FLAG];

interface FlagGameScreenProps {
  onGameOver: (score: number, endedAt?: number) => void;
  onTimerStart: (startedAt: number) => void;
  hapticsEnabled?: boolean;
  darkMode?: boolean;
  onBackToHome?: () => void;
}

const FlagGameScreen: React.FC<FlagGameScreenProps> = ({ onGameOver, onTimerStart, hapticsEnabled = true, darkMode = false, onBackToHome }) => {
  const { score, scoreRef, addPoints } = useGameScore();
  const [countries, setCountries] = useState<Country[]>([]);
  const [correctCountryIndex, setCorrectCountryIndex] = useState(-1);
  const [targetCountryName, setTargetCountryName] = useState('');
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

  // 応援の言葉リスト（国旗モード用）
  const encouragementMessages = [
    'ナイス国旗',
    'いい国旗',
    '国旗つめ！',
    '世界一周',
    'よっ国旗マスター',
    '国旗はいいぞ',
    '世界を知る',
    'センター地理100点デスカ？',
  ];

  const generateNewCountries = useCallback(() => {
    if (gameEndedRef.current) {return;}
    
    setFeedback(null);
    setEncouragementMessage(''); // 応援メッセージをリセット
    
    // ランダムに2つの国を選択
    const shuffledCountries = shuffle(COUNTRIES);
    const selectedCountries = shuffledCountries.slice(0, 2);
    
    // どちらが正解かをランダムに決定
    const correctIndex = Math.floor(Math.random() * 2);
    const targetCountry = selectedCountries[correctIndex];
    
    setCountries(selectedCountries);
    setCorrectCountryIndex(correctIndex);
    setTargetCountryName(targetCountry.name);
  }, [gameEndedRef]);

  useEffect(() => {
    generateNewCountries();
  }, [generateNewCountries]);

  const handleChoice = (index: number) => {
    if (!tryAnswer()) {return;}

    const isCorrect = index === correctCountryIndex;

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
    
    afterFeedback(generateNewCountries);
  };

  const shortScreen = useShortGameViewport();
  return (
    <GameFrame
      mode={GameMode.FLAG}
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
          <Text style={[styles.questionText, darkMode && styles.questionTextDark]}>{targetCountryName}</Text>
          <Text style={[styles.questionText, darkMode && styles.questionTextDark]}>の国旗はどっち？</Text>
        </View>
        <View style={styles.choicesContainer}>
          {countries.map((country, index) => (
            <TouchableOpacity
              key={index}
              accessibilityRole="button"
              accessibilityLabel={`選択肢${index + 1}、${country.name}の国旗`}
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
              <Text accessible={false} style={[styles.flagEmoji, shortScreen && styles.flagEmojiShort]}>{countryCodeToFlagEmoji(country.code)}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <AnswerFeedback
          mode={GameMode.FLAG}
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
  },
  questionContainerShort: { marginBottom: 8 },
  questionText: {
    fontSize: 24,
    fontWeight: FONT_WEIGHT_BOLD,
    color: '#374151',
    textAlign: 'center',
    fontFamily: MARU_GOTHIC_FONT,
  },
  choicesContainer: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '100%',
    maxWidth: 384,
  },
  choiceButton: {
    width: '48%',
    maxWidth: 144,
    aspectRatio: 1,
    backgroundColor: '#f0fdf4',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    borderWidth: 2,
    borderColor: '#e5e7eb',
  },
  choiceButtonShort: { maxWidth: 112, padding: 8 },
  choiceButtonInactive: {
    opacity: 0.5,
  },
  flagEmoji: {
    fontSize: 72,
    lineHeight: 88,
  },
  flagEmojiShort: { fontSize: 54, lineHeight: 66 },
  questionTextDark: {
    color: '#f9fafb',
  },
  choiceButtonDark: {
    backgroundColor: '#374151',
    borderColor: '#4b5563',
  },
});

export default FlagGameScreen;
