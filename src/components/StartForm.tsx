import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FONT_WEIGHT_BOLD, FONT_WEIGHT_SEMIBOLD, MARU_GOTHIC_FONT } from '../constants/fonts';
import { getPlayerNameValidationError, normalizePlayerName } from '../domain/rankings';
import { GAME_MODE_CONFIG } from '../gameConfig';
import { observePlayerDataDeletion } from '../services/playerDataRevision';
import { isRankingModerationError } from '../services/rankingsApiClient';
import { getTheme } from '../theme';
import type { GameMode, IslandRegion } from '../types';
import PlayerNameField from './ui/PlayerNameField';
import StatusBanner from './ui/StatusBanner';

type Props = {
  onStart: (name: string, mode: GameMode, region: IslandRegion) => void | Promise<void>;
  selectedMode: GameMode;
  selectedIslandRegion: IslandRegion;
  savedPlayerName: string;
  settingsReady: boolean;
  onlineRankingsEnabled: boolean;
  isPreparingGame: boolean;
  darkMode: boolean;
  short: boolean;
};

const StartForm = ({
  onStart, selectedMode, selectedIslandRegion, savedPlayerName, settingsReady,
  onlineRankingsEnabled, isPreparingGame, darkMode, short,
}: Props) => {
  const [name, setName] = useState(savedPlayerName);
  const nameEdited = useRef(false);
  const [inputError, setInputError] = useState('');
  const config = GAME_MODE_CONFIG[selectedMode];
  const theme = getTheme(darkMode);
  const caption = !settingsReady ? '12文字以内で入力してください。'
    : onlineRankingsEnabled ? 'ランキング参加時に名前が公開されます。' : 'このプレイの名前は公開されません。';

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
    <View style={styles.startSection}>
      {settingsReady && !onlineRankingsEnabled && (
        <StatusBanner
          message="オンラインランキングはオフです。スコアはこの端末だけに保存されます。"
          tone="info"
          darkMode={darkMode}
        />
      )}
      <PlayerNameField
        value={name}
        disabled={isPreparingGame}
        onChange={(value) => {
          nameEdited.current = true;
          setName(value);
          if (inputError) {setInputError('');}
        }}
        onSubmit={handleSubmit}
        caption={caption}
        errorId={inputError ? 'start-name-error' : undefined}
        darkMode={darkMode}
      />
      {Boolean(inputError) && (
        <Text nativeID="start-name-error" accessibilityRole="alert" style={[styles.inputError, { color: theme.danger }]}>
          {inputError}
        </Text>
      )}
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`${config.shortLabel}モードでゲームを開始`}
        accessibilityState={{ disabled: !settingsReady || isPreparingGame, busy: isPreparingGame }}
        disabled={!settingsReady || isPreparingGame}
        onPress={handleSubmit}
        style={[styles.startButton, short && styles.startButtonShort,
          { backgroundColor: config.accent, opacity: isPreparingGame ? 0.65 : 1 }]}
      >
        <Text style={styles.startButtonText}>{isPreparingGame ? '準備中...' : 'ゲーム開始'}</Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  startSection: { width: '100%', gap: 6 },
  inputError: {
    marginTop: 6,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: FONT_WEIGHT_SEMIBOLD,
  },
  startButton: {
    width: '100%',
    minHeight: 52,
    marginTop: 8,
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

export default StartForm;
