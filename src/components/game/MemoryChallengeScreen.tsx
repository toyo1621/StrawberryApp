import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { DISTRACTOR_EMOJIS } from '../../constants';
import { FONT_WEIGHT_BOLD, MARU_GOTHIC_FONT } from '../../constants/fonts';
import { describeEmoji, shuffle } from '../../domain/game';
import { getTheme } from '../../theme';
import { useGameViewport, useShortGameViewport } from '../GameViewport';
import ScreenHeading from '../ui/ScreenHeading';

type MemoryChallengeScreenProps = {
  currentScore: number;
  correctAnswer: string;
  bonusPoints: number;
  prompt: string;
  title: string;
  onComplete: (finalScore: number) => void;
  darkMode?: boolean;
};

const MemoryChallengeScreen: React.FC<MemoryChallengeScreenProps> = ({
  currentScore,
  correctAnswer,
  bonusPoints,
  prompt,
  title,
  onComplete,
  darkMode = false,
}) => {
  const [result, setResult] = useState<'correct' | 'incorrect' | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const answeredRef = useRef(false);
  const theme = getTheme(darkMode);
  const shortScreen = useShortGameViewport();
  const { width } = useGameViewport();
  const singleRow = shortScreen && width >= 260;
  const options = useMemo(() => {
    const alternatives = shuffle(DISTRACTOR_EMOJIS.filter((emoji) => emoji !== correctAnswer)).slice(0, 3);
    return shuffle([correctAnswer, ...alternatives]);
  }, [correctAnswer]);

  useEffect(() => () => {
    if (timeoutRef.current) {clearTimeout(timeoutRef.current);}
  }, []);

  const handleAnswer = (answer: string) => {
    if (answeredRef.current) {return;}
    answeredRef.current = true;
    const correct = answer === correctAnswer;
    setResult(correct ? 'correct' : 'incorrect');
    timeoutRef.current = setTimeout(() => {
      onComplete(currentScore + (correct ? bonusPoints : 0));
    }, 1_200);
  };

  return (
    <ScrollView style={{ backgroundColor: theme.background }} contentContainerStyle={[styles.screen, shortScreen && styles.screenShort]}>
      <View style={[styles.surface, shortScreen && styles.surfaceShort, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <ScreenHeading style={[styles.title, shortScreen && styles.titleShort, { color: theme.text }]}>{title}</ScreenHeading>
        <Text style={[styles.prompt, shortScreen && styles.promptShort, { color: theme.textMuted }]}>{prompt}</Text>
        <Text style={[styles.bonus, shortScreen && styles.bonusShort, { color: theme.focus }]}>正解で +{bonusPoints}点</Text>

        {!result ? (
          <View style={[styles.options, shortScreen && styles.optionsShort, singleRow && styles.optionsRow]}>
            {options.map((option, index) => (
              <TouchableOpacity
                key={`${option}-${index}`}
                accessibilityRole="button"
                accessibilityLabel={`選択肢${index + 1}、${describeEmoji(option)}`}
                onPress={() => handleAnswer(option)}
                style={[styles.option, singleRow && styles.optionShort, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}
              >
                <Text accessible={false} style={[styles.optionEmoji, shortScreen && styles.optionEmojiShort]}>{option}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : (
          <View accessibilityLiveRegion="assertive" style={[styles.result, shortScreen && styles.resultShort]}>
            <Text style={[styles.resultTitle, { color: result === 'correct' ? theme.success : theme.danger }]}>
              {result === 'correct' ? '正解！' : '残念！'}
            </Text>
            <Text style={[styles.resultText, { color: theme.textMuted }]}>
              {result === 'correct'
                ? `+${bonusPoints}点を獲得しました。`
                : `正解は${describeEmoji(correctAnswer)}でした。`}
            </Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  screenShort: { padding: 8 },
  surface: {
    width: '100%',
    maxWidth: 480,
    minHeight: 420,
    borderWidth: 1,
    borderRadius: 8,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  surfaceShort: { minHeight: 0, padding: 12 },
  title: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 24,
    lineHeight: 32,
    fontWeight: FONT_WEIGHT_BOLD,
    textAlign: 'center',
  },
  titleShort: { fontSize: 20, lineHeight: 26 },
  prompt: {
    marginTop: 10,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 17,
    lineHeight: 26,
    textAlign: 'center',
  },
  promptShort: { marginTop: 4, fontSize: 15, lineHeight: 22 },
  bonus: {
    marginTop: 8,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 15,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  bonusShort: { marginTop: 4 },
  options: {
    width: '100%',
    marginTop: 24,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 12,
  },
  optionsShort: { marginTop: 12, gap: 8 },
  optionsRow: { flexWrap: 'nowrap' },
  option: {
    width: '46%',
    maxWidth: 112,
    height: 96,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionShort: { width: 'auto', flexBasis: 0, flexGrow: 1, maxWidth: 96, height: 72 },
  optionEmoji: { fontSize: 48, lineHeight: 58 },
  optionEmojiShort: { fontSize: 36, lineHeight: 44 },
  result: { minHeight: 180, alignItems: 'center', justifyContent: 'center' },
  resultShort: { minHeight: 88 },
  resultTitle: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 30,
    lineHeight: 38,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  resultText: {
    marginTop: 8,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
  },
});

export default MemoryChallengeScreen;
