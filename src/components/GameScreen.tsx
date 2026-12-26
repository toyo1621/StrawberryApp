import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';
import { DISTRACTOR_EMOJIS, CHOICE_COUNT, MEMORY_GAME_CHANCE } from '../constants';
import { MARU_GOTHIC_FONT, FONT_WEIGHT_BOLD } from '../constants/fonts';
import { describeEmoji, shuffle } from '../domain/game';
import { GAMEPLAY_RULES, ticksToSeconds } from '../gameRules';
import { useAnswerCooldown } from '../hooks/useAnswerCooldown';
import { useGameScore } from '../hooks/useGameScore';
import { useGameTimer } from '../hooks/useGameTimer';
import { GameMode } from '../types';
import GameFrame from './game/GameFrame';
import { useShortGameViewport } from './GameViewport';

const RULES = GAMEPLAY_RULES[GameMode.STRAWBERRY];

interface GameScreenProps {
  onGameOver: (score: number, endedAt?: number) => void;
  onMemoryGame: (score: number, lastDistractor: string, firstDistractor: string, endedAt: number) => void;
  onTimerStart: (startedAt: number) => void;
  hapticsEnabled?: boolean;
  darkMode?: boolean;
  onShowJuice?: (show: boolean) => void;
  onBackToHome?: () => void;
}

const GameScreen: React.FC<GameScreenProps> = ({ onGameOver, onMemoryGame, onTimerStart, hapticsEnabled = true, darkMode = false, onShowJuice, onBackToHome }) => {
  const { score, scoreRef, addPoints } = useGameScore();
  const consecutiveCorrectRef = useRef(0);
  const [items, setItems] = useState<string[]>([]);
  const [strawberryIndex, setStrawberryIndex] = useState(-1);
  const [isGoldStrawberry, setIsGoldStrawberry] = useState(false);
  const [isWholeCake, setIsWholeCake] = useState(false);
  const [feedback, setFeedback] = useState<{ index: number; type: 'correct' | 'incorrect' } | null>(null);
  const [encouragementMessage, setEncouragementMessage] = useState<string>('');
  const [showAttackMessage, setShowAttackMessage] = useState(false);
  const attackMessageTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const distractorHistoryRef = useRef<string[]>([]);
  const timeLeftRef = useRef(RULES.initialTimeTicks);

  const handleTimeExpired = useCallback((endedAt: number) => {
    const finalScore = scoreRef.current;
    const distractors = distractorHistoryRef.current;
    if (Math.random() < MEMORY_GAME_CHANCE && distractors.length > 0) {
      onMemoryGame(finalScore, distractors[distractors.length - 1], distractors[0], endedAt);
      return;
    }
    onGameOver(finalScore, endedAt);
  }, [onGameOver, onMemoryGame, scoreRef]);
  const { adjustTime, isPlaying, gameEnded, gameEndedRef, timeLeft } = useGameTimer({
    initialTicks: RULES.initialTimeTicks,
    maximumDurationTicks: RULES.maxSessionTicks,
    onExpire: handleTimeExpired,
    onStart: onTimerStart,
  });
  const { canAnswer, tryAnswer, afterFeedback } = useAnswerCooldown(isPlaying, gameEnded, Boolean(feedback));

  useEffect(() => {
    timeLeftRef.current = timeLeft;
  }, [timeLeft]);
  
  // 応援の言葉リスト（通常時）
  const encouragementMessages = [
    'いいねー',
    'ナイストロベリー',
    'いちごつめ！',
    'いいよー',
    '熟してる！',
    '美味しい！',
    '一期一会',
    '3150',
    'いちごは野菜らしい',
    'バラ科だよ',
    'ヘタから行く派？',
  ];
  
  // 応援の言葉リスト（フィーバーモード時）
  const feverEncouragementMessages = [
    'いいねー',
    'ナイストロベリー',
    'いちごつめ！',
    'いいよー',
    '熟してる！',
    '美味しい！',
    '一期一会',
    '3150',
    'いちごは野菜らしい',
    'バラ科だよ',
    'ヘタから行く派？',
    'ラストスパート',
  ];

  const generateNewItems = useCallback(() => {
    if (gameEndedRef.current) {
      return;
    }
    
    setFeedback(null);
    setEncouragementMessage(''); // 応援メッセージをリセット
    
    // フィーバーモード判定（残り10秒 = 100 * 0.1秒）
    const isFeverMode = timeLeftRef.current <= RULES.fever.thresholdTicks;
    const feverMultiplier = isFeverMode ? RULES.fever.specialChanceMultiplier : 1;
    
    // Check if this should be a whole cake (highest priority)
    const shouldBeWholeCake = Math.random() < (RULES.wholeCake.chance * feverMultiplier);
    // Check if this should be a gold strawberry (if not whole cake)
    const shouldBeGold = !shouldBeWholeCake && Math.random() < (RULES.shortCake.chance * feverMultiplier);
    
    setIsGoldStrawberry(shouldBeGold);
    setIsWholeCake(shouldBeWholeCake);
    
    const newStrawberryIndex = Math.floor(Math.random() * CHOICE_COUNT);
    const newItems: string[] = new Array(CHOICE_COUNT).fill('');
    
    if (shouldBeWholeCake) {
      newItems[newStrawberryIndex] = '🎂';
    } else if (shouldBeGold) {
      newItems[newStrawberryIndex] = '🍰';
    } else {
      newItems[newStrawberryIndex] = '🍓';
    }

    const distractors = shuffle(DISTRACTOR_EMOJIS);
    let distractorCursor = 0;

    for (let i = 0; i < CHOICE_COUNT; i++) {
      if (i !== newStrawberryIndex) {
        const distractor = distractors[distractorCursor++];
        newItems[i] = distractor;
        
        distractorHistoryRef.current.push(distractor);
      }
    }
    
    setStrawberryIndex(newStrawberryIndex);
    setItems(newItems);
  }, [gameEndedRef]);

  useEffect(() => {
    generateNewItems();
    
    return () => {
      if (attackMessageTimeoutRef.current) {
        clearTimeout(attackMessageTimeoutRef.current);
      }
    };
  }, [generateNewItems]);

  const handleChoice = (index: number) => {
    // 重複クリック防止の強化
    if (!tryAnswer()) {return;}

    const isCorrect = index === strawberryIndex;

    if (isCorrect) {
      let points: number = RULES.regularPoints;
      let bonusTicks = 0;
      if (isWholeCake) {
        points = RULES.wholeCake.points;
        bonusTicks += RULES.wholeCake.timeBonusTicks;
      } else if (isGoldStrawberry) {
        points = RULES.shortCake.points;
        bonusTicks += RULES.shortCake.timeBonusTicks;
      }
      addPoints(points);
      
      consecutiveCorrectRef.current += 1;
      if (consecutiveCorrectRef.current >= RULES.streak.startsAt) {
        bonusTicks += RULES.streak.timeBonusTicks;
      }
      if (bonusTicks > 0) {
        adjustTime(bonusTicks);
      }
      
      setFeedback({ index, type: 'correct' });
      // 応援メッセージをランダムに選択（フィーバーモード時は「ラストスパート」を含む）
      const isFeverMode = timeLeft <= RULES.fever.thresholdTicks;
      const messages = isFeverMode ? feverEncouragementMessages : encouragementMessages;
      const randomMessage = messages[Math.floor(Math.random() * messages.length)];
      setEncouragementMessage(randomMessage);
      // ハプティックフィードバック（正解）
      if (hapticsEnabled) {
        if (isWholeCake) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        } else if (isGoldStrawberry) {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
        } else {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        }
      }
    } else {
      // 時間を減らす（ペナルティ）
      adjustTime(-RULES.penaltyTicks);
      consecutiveCorrectRef.current = 0;
      setFeedback({ index, type: 'incorrect' });
      // いちご汁を表示（イライラ要素）
      if (onShowJuice) {
        onShowJuice(true);
      }
      // 攻撃メッセージを表示
      setShowAttackMessage(true);
      // 3秒後にメッセージを非表示にする
      if (attackMessageTimeoutRef.current) {
        clearTimeout(attackMessageTimeoutRef.current);
      }
      attackMessageTimeoutRef.current = setTimeout(() => {
        setShowAttackMessage(false);
      }, 3000);
      // ハプティックフィードバック（不正解）
      if (hapticsEnabled) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      }
    }
    
    afterFeedback(generateNewItems);
  };

  const isFeverMode = timeLeft <= RULES.fever.thresholdTicks;
  const layout = useShortGameViewport() ? compactLayout : regularLayout;

  return (
    <GameFrame
      mode={GameMode.STRAWBERRY}
      score={score}
      timeLeft={timeLeft}
      initialTimeTicks={RULES.initialTimeTicks}
      dangerThresholdTicks={RULES.dangerThresholdTicks}
      darkMode={darkMode}
      onBackToHome={onBackToHome}
      specialBarColor={isFeverMode ? '#facc15' : undefined}
    >
      <View style={[styles.gameArea, layout.gameArea]}>
        {isWholeCake ? (
          <>
            <Text style={[styles.questionText, layout.specialText, darkMode && styles.questionTextDark]}>
              🎂 ホールケーキはどっち？
            </Text>
            <Text style={[styles.pointsTextPurple, layout.specialText, darkMode && styles.pointsTextPurpleDark]}>
              🎂 5点ゲット！
            </Text>
          </>
        ) : isGoldStrawberry ? (
          <>
            <Text style={[styles.questionText, layout.specialText, darkMode && styles.questionTextDark]}>
              🍰 ケーキはどっち？ 🍰
            </Text>
            <Text style={[styles.pointsTextYellow, layout.specialText, darkMode && styles.pointsTextYellowDark]}>
              🍰 3点ゲット！
            </Text>
          </>
        ) : (
          <Text style={[styles.questionText, layout.normalText, darkMode && styles.questionTextDark]}>いちごはどっち？</Text>
        )}
        <View style={styles.choicesContainer}>
          {items.map((item, index) => (
            <TouchableOpacity
              key={index}
              accessibilityRole="button"
              accessibilityLabel={`選択肢${index + 1}、${describeEmoji(item)}`}
              accessibilityState={{ disabled: !canAnswer }}
              onPress={() => handleChoice(index)}
              disabled={!canAnswer}
              style={[
                styles.choiceButton,
                layout.choice,
                darkMode && styles.choiceButtonDark,
                feedback && feedback.index === index && feedback.type === 'correct' && styles.choiceButtonCorrect,
                feedback && feedback.index !== index && styles.choiceButtonInactive,
                gameEnded && styles.choiceButtonInactive,
              ]}
            >
              <Text style={layout.emoji}>{item}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {/* 応援メッセージ表示（常にスペースを確保） */}
        <View style={[styles.encouragementContainer, layout.encouragement]}>
          {encouragementMessage && feedback && feedback.type === 'correct' ? (
            <Text accessibilityLiveRegion="polite" style={[styles.encouragementText, darkMode && styles.encouragementTextDark]}>
              {encouragementMessage}
            </Text>
          ) : null}
        </View>
      </View>
      
      {/* フィーバーモード表示（画面下） */}
      {isFeverMode && (
        <View style={[styles.feverContainer, layout.fever]}>
          <Text style={[styles.feverText, darkMode && styles.feverTextDark]}>
            ✨ 特別アイテム出現率10倍
          </Text>
        </View>
      )}
      
      {/* 攻撃メッセージ表示（画面下） */}
      {showAttackMessage && (
        <View style={styles.attackMessageContainer}>
          <Text accessibilityLiveRegion="assertive" style={[styles.attackMessageText, darkMode && styles.attackMessageTextDark]}>
            不正解。残り時間が{ticksToSeconds(RULES.penaltyTicks)}秒減りました。
          </Text>
        </View>
      )}
    </GameFrame>
  );
};

const regularLayout = StyleSheet.create({
  gameArea: { minHeight: 300 },
  specialText: { marginBottom: 16 },
  normalText: { marginBottom: 32 },
  choice: { maxWidth: 144 },
  emoji: { fontSize: 72 },
  encouragement: { marginTop: 16, minHeight: 32 },
  fever: { marginTop: 16 },
});

const compactLayout = StyleSheet.create({
  gameArea: { minHeight: 0 },
  specialText: { marginBottom: 6 },
  normalText: { marginBottom: 6 },
  choice: { maxWidth: 112 },
  emoji: { fontSize: 54 },
  encouragement: { marginTop: 8, minHeight: 24 },
  fever: { marginTop: 4 },
});

const styles = StyleSheet.create({
  questionTextDark: {
    color: '#f9fafb',
  },
  choiceButtonDark: {
    backgroundColor: '#374151',
  },
  feverTextDark: {
    color: '#fde047',
  },
  feverContainer: {
    alignItems: 'center',
    marginBottom: 0,
  },
  feverText: {
    fontSize: 24,
    fontWeight: FONT_WEIGHT_BOLD,
    color: '#854d0e',
    fontFamily: MARU_GOTHIC_FONT,
  },
  gameArea: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  questionText: {
    fontSize: 24,
    fontWeight: FONT_WEIGHT_BOLD,
    color: '#374151',
    fontFamily: MARU_GOTHIC_FONT,
  },
  pointsTextPurple: {
    fontSize: 18,
    fontWeight: FONT_WEIGHT_BOLD,
    color: '#7e22ce',
    fontFamily: MARU_GOTHIC_FONT,
  },
  pointsTextPurpleDark: {
    color: '#d8b4fe',
  },
  pointsTextYellow: {
    fontSize: 18,
    fontWeight: FONT_WEIGHT_BOLD,
    color: '#854d0e',
    fontFamily: MARU_GOTHIC_FONT,
  },
  pointsTextYellowDark: {
    color: '#fde047',
  },
  choicesContainer: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '100%',
    maxWidth: 384,
  },
  choiceButton: {
    width: '48%',
    aspectRatio: 1,
    backgroundColor: '#fdf2f8',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceButtonCorrect: {
    borderWidth: 4,
    borderColor: '#4ade80',
  },
  choiceButtonInactive: {
    opacity: 0.5,
  },
  encouragementContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  encouragementText: {
    fontSize: 20,
    fontWeight: FONT_WEIGHT_BOLD,
    color: '#ec4899',
    fontFamily: MARU_GOTHIC_FONT,
  },
  encouragementTextDark: {
    color: '#f9a8d4',
  },
  attackMessageContainer: {
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 0,
  },
  attackMessageText: {
    fontSize: 20,
    fontWeight: FONT_WEIGHT_BOLD,
    color: '#ef4444',
    fontFamily: MARU_GOTHIC_FONT,
  },
  attackMessageTextDark: {
    color: '#f87171',
  },
});

export default GameScreen;
