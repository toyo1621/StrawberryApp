import React from 'react';
import { Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { FONT_WEIGHT_BOLD, MARU_GOTHIC_FONT } from '../constants/fonts';
import { getTheme } from '../theme';

type Props = {
  name: string;
  hasError: boolean;
  darkMode: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
};

const MyPageNameEditor = ({ name, hasError, darkMode, onChange, onSave }: Props) => {
  const theme = getTheme(darkMode);
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" aria-level={2} style={[styles.sectionTitle, { color: theme.text }]}>プレイヤー名</Text>
      <TextInput
        value={name}
        onChangeText={onChange}
        accessibilityLabel="プレイヤー名"
        accessibilityHint="今後のランキング参加時に公開する12文字までの名前です"
        {...(Platform.OS === 'web' ? {
          'aria-describedby': `my-page-name-caption${hasError ? ' my-page-name-error' : ''}`,
          'aria-invalid': hasError,
        } : {})}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="名前を入力"
        placeholderTextColor={theme.textMuted}
        style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
      />
      <Text nativeID="my-page-name-caption" style={[styles.caption, { color: theme.textMuted }]}>
        今後のランキング参加時に公開されます。過去の記録の名前は変わりません。
      </Text>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="プレイヤー名を保存" onPress={onSave}
        style={[styles.primaryButton, { backgroundColor: theme.action }]}>
        <Text style={styles.primaryButtonText}>名前を保存</Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  section: { width: '100%', gap: 10 },
  sectionTitle: { fontFamily: MARU_GOTHIC_FONT, fontSize: 19, lineHeight: 26, fontWeight: FONT_WEIGHT_BOLD },
  input: { width: '100%', minHeight: 48, borderWidth: 1, borderRadius: 8, paddingHorizontal: 14,
    fontFamily: MARU_GOTHIC_FONT, fontSize: 16 },
  caption: { fontFamily: MARU_GOTHIC_FONT, fontSize: 13, lineHeight: 18 },
  primaryButton: { minHeight: 48, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { color: '#ffffff', fontFamily: MARU_GOTHIC_FONT, fontSize: 15, fontWeight: FONT_WEIGHT_BOLD },
});

export default MyPageNameEditor;
