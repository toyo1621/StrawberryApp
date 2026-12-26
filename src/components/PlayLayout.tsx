import React, { type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useGameViewport } from './GameViewport';
import { getTheme } from '../theme';

type Props = {
  darkMode: boolean;
  children: ReactNode;
  ranking: ReactNode;
};

const PlayLayout = ({ darkMode, children, ranking }: Props) => {
  const { width, height } = useGameViewport();
  const wide = width >= 760;
  const short = height <= 430;
  const compact = short || width < 480 || height < 800;
  const gap = short ? 8 : compact ? 12 : 20;
  const theme = getTheme(darkMode);

  // Changing the tree at the breakpoint would discard the draft name and keyboard focus.
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={[styles.scroll, { paddingVertical: short ? 4 : compact ? 8 : 20 }]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={[
        styles.surface,
        wide && styles.wide,
        { backgroundColor: theme.surface, borderColor: theme.border, padding: short ? 8 : compact ? 14 : 20, gap },
      ]}>
        <View style={[{ gap }, wide && styles.column]}>{children}</View>
        <View style={[
          styles.ranking,
          wide && styles.column,
          wide && styles.divider,
          { borderColor: theme.border },
        ]}>
          {ranking}
        </View>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 16 },
  surface: { width: '100%', maxWidth: 560, borderWidth: 1, borderRadius: 8 },
  wide: { maxWidth: 1024, flexDirection: 'row' },
  column: { flex: 1, minWidth: 0 },
  ranking: { gap: 12 },
  divider: { paddingLeft: 20, borderLeftWidth: 1 },
});

export default PlayLayout;
