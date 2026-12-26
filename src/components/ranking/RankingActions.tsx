import React, { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { getTheme } from '../../theme';
import type { RankingEntry } from '../../types';
type Props = { entry: RankingEntry; darkMode: boolean; expanded: boolean; onOpen: () => void };

const RankingActions = ({ entry, darkMode, expanded, onOpen }: Props) => {
  const [hovered, setHovered] = useState(false);
  const theme = getTheme(darkMode);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${entry.playerName}の通報・ブロック`}
      accessibilityHint="ランキングの操作メニューを開きます" onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)}
      accessibilityState={{ expanded }} onPress={onOpen} style={styles.iconButton}>
      <Text accessible={false} style={{ fontSize: 24, color: theme.textMuted }}>⋮</Text>
      {hovered && <Text style={[styles.tooltip, { color: theme.surface, backgroundColor: theme.text }]}>通報・ブロック</Text>}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  tooltip: { position: 'absolute', bottom: 42, right: 0, padding: 6, width: 120, fontSize: 12, borderRadius: 4, zIndex: 1 },
});

export default RankingActions;
