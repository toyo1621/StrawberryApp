import React, { useEffect, useRef } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { FONT_WEIGHT_BOLD, MARU_GOTHIC_FONT } from '../../constants/fonts';
import { MAX_PLAYER_NAME_LENGTH, normalizePlayerName } from '../../domain/rankings';
import { getTheme } from '../../theme';

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  caption: string;
  errorId?: string;
  disabled?: boolean;
  darkMode: boolean;
  profile?: boolean;
};

const PlayerNameField = ({ value, onChange, onSubmit, caption, errorId, disabled, darkMode, profile }: Props) => {
  const theme = getTheme(darkMode);
  const input = useRef<TextInput>(null);
  const length = [...normalizePlayerName(value)].length;
  const tooLong = length > MAX_PLAYER_NAME_LENGTH;
  const label = 'プレイヤー名';
  const captionId = profile ? 'my-page-name-caption' : 'start-name-description';
  useEffect(() => {
    if (errorId && !disabled) {input.current?.focus();}
  }, [errorId, disabled]);

  return (
    <View style={styles.field}>
      <View style={styles.row}>
        <Text
          accessibilityRole={profile ? 'header' : undefined}
          aria-level={profile ? 2 : undefined}
          style={[styles.label, profile && styles.heading, { color: theme.text }]}
        >{label}</Text>
        <Text style={[styles.count, { color: tooLong ? theme.danger : theme.textMuted }]}>
          {length} / {MAX_PLAYER_NAME_LENGTH}文字
        </Text>
      </View>
      <TextInput
        ref={input}
        value={value}
        editable={!disabled}
        onChangeText={onChange}
        blurOnSubmit={false}
        onSubmitEditing={onSubmit}
        accessibilityLabel={label}
        accessibilityHint={`${MAX_PLAYER_NAME_LENGTH}文字以内。${caption}`}
        {...(Platform.OS === 'web' ? {
          'aria-describedby': errorId ? `${captionId} ${errorId}` : captionId,
          'aria-invalid': Boolean(errorId),
        } : {})}
        autoCapitalize="none"
        autoCorrect={false}
        enterKeyHint={profile ? 'done' : 'go'}
        returnKeyType={profile ? 'done' : 'go'}
        placeholder="名前を入力"
        placeholderTextColor={theme.textMuted}
        style={[styles.input, {
          backgroundColor: theme.input, color: theme.text,
          borderColor: errorId || tooLong ? theme.danger : theme.textMuted,
        }]}
      />
      <Text nativeID={captionId} style={[styles.caption, { color: theme.textMuted }]}>{caption}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  field: { gap: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 6 },
  label: { fontFamily: MARU_GOTHIC_FONT, fontSize: 15, fontWeight: FONT_WEIGHT_BOLD },
  heading: { fontSize: 19, lineHeight: 26 },
  count: { fontFamily: MARU_GOTHIC_FONT, fontSize: 13, fontVariant: ['tabular-nums'] },
  input: { width: '100%', minHeight: 48, borderWidth: 1, borderRadius: 8, paddingHorizontal: 14,
    fontFamily: MARU_GOTHIC_FONT, fontSize: 16 },
  caption: { fontFamily: MARU_GOTHIC_FONT, fontSize: 13, lineHeight: 18 },
});

export default PlayerNameField;
