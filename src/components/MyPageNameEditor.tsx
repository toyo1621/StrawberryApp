import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FONT_WEIGHT_BOLD, MARU_GOTHIC_FONT } from '../constants/fonts';
import PlayerNameField from './ui/PlayerNameField';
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
      <PlayerNameField
        profile value={name} onChange={onChange} onSubmit={onSave}
        errorId={hasError ? 'my-page-name-error' : undefined}
        caption="今後のランキング参加時に公開されます。過去の記録の名前は変わりません。"
        darkMode={darkMode}
      />
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="プレイヤー名を保存" onPress={onSave}
        style={[styles.primaryButton, { backgroundColor: theme.action }]}>
        <Text style={styles.primaryButtonText}>名前を保存</Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  section: { width: '100%', gap: 10 },
  primaryButton: { minHeight: 48, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { color: '#ffffff', fontFamily: MARU_GOTHIC_FONT, fontSize: 15, fontWeight: FONT_WEIGHT_BOLD },
});

export default MyPageNameEditor;
