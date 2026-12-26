import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { useLeaderboard } from '../../hooks/useLeaderboard';
import { getTheme } from '../../theme';
import StatusBanner from '../ui/StatusBanner';

const LeaderboardStatus = ({ leaderboard, darkMode }: {
  leaderboard: ReturnType<typeof useLeaderboard>;
  darkMode: boolean;
}) => {
  if (leaderboard.state !== 'cached' && leaderboard.state !== 'unavailable') {return null;}
  const theme = getTheme(darkMode);
  const message = leaderboard.state === 'cached' && leaderboard.entries.length > 0
    ? '最新のランキングを取得できないため、保存済みの公開ランキングを表示しています。'
    : '現在ランキングを取得できません。ゲームは遊べます。';
  return (
    <View style={styles.container}>
      <StatusBanner message={message} darkMode={darkMode} />
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="ランキングを再読み込み"
        onPress={leaderboard.retry}
        style={[styles.retry, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
      >
        <Text style={{ color: theme.text }}>再読み込み</Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { gap: 8 },
  retry: { minHeight: 44, borderWidth: 1, borderRadius: 6, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center' },
});

export default LeaderboardStatus;
