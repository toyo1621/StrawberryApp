import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FONT_WEIGHT_BOLD, MARU_GOTHIC_FONT } from '../constants/fonts';
import { getIslandRegionLabel } from '../domain/islandRegions';
import type { AppTheme } from '../theme';
import { GameMode, type RankingEntry } from '../types';

const PAGE_SIZE = 10;

const formatDate = (value: string): string => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {return '日時不明';}
  return new Intl.DateTimeFormat('ja-JP', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(date);
};

type ScoreHistoryListProps = {
  entries: RankingEntry[];
  mode: GameMode;
  unit: string;
  notice: string | null;
  accent: string;
  theme: AppTheme;
};

const ScoreHistoryList = ({ entries, mode, unit, notice, accent, theme }: ScoreHistoryListProps) => {
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const remaining = Math.max(0, entries.length - visibleCount);
  return (
    <View style={[styles.history, { borderColor: theme.border }]}>
      {notice && <Text accessibilityLiveRegion="polite" style={[styles.notice, { color: theme.textMuted }]}>{notice}</Text>}
      {entries.length > PAGE_SIZE && (
        <Text accessibilityLiveRegion="polite" style={[styles.notice, { color: theme.textMuted }]}>
          {`${entries.length}件中${Math.min(visibleCount, entries.length)}件を表示`}
        </Text>
      )}
      {entries.length === 0 ? (
        <Text style={[styles.empty, { color: theme.textMuted }]}>表示できる履歴はありません。</Text>
      ) : entries.slice(0, visibleCount).map((entry) => {
        const regionLabel = mode === GameMode.ISLAND ? getIslandRegionLabel(entry.islandRegion) : null;
        return (
          <View key={entry.id} accessible
            accessibilityLabel={`${entry.score}${unit}${regionLabel ? `、${regionLabel}` : ''}、${formatDate(entry.createdAt)}`}
            style={[styles.row, { borderBottomColor: theme.border }]}>
            <View style={styles.scoreGroup}>
              <Text style={[styles.score, { color: accent }]}>{entry.score} {unit}</Text>
              {regionLabel && <Text style={[styles.region, { color: theme.textMuted }]}>{regionLabel}</Text>}
            </View>
            <Text style={[styles.date, { color: theme.textMuted }]}>{formatDate(entry.createdAt)}</Text>
          </View>
        );
      })}
      {entries.length > PAGE_SIZE && (
        <TouchableOpacity accessibilityRole="button"
          accessibilityLabel={remaining ? `スコア履歴をさらに表示。残り${remaining}件` : 'スコア履歴を折りたたむ'}
          onPress={() => setVisibleCount((count) => count < entries.length ? count + PAGE_SIZE : PAGE_SIZE)}
          style={[styles.more, { borderTopColor: theme.border }]}>
          <Text style={[styles.moreText, { color: accent }]}>
            {remaining ? `さらに表示（残り${remaining}件）` : '折りたたむ'}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  history: { width: '100%', borderWidth: 1, borderRadius: 8, overflow: 'hidden' },
  notice: { paddingHorizontal: 12, paddingVertical: 10, fontFamily: MARU_GOTHIC_FONT, fontSize: 14, lineHeight: 20 },
  empty: { padding: 20, fontFamily: MARU_GOTHIC_FONT, fontSize: 14, textAlign: 'center' },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8 },
  scoreGroup: { flexShrink: 1 },
  score: { fontFamily: MARU_GOTHIC_FONT, fontSize: 15, fontWeight: FONT_WEIGHT_BOLD },
  region: { marginTop: 2, fontFamily: MARU_GOTHIC_FONT, fontSize: 12 },
  date: { marginLeft: 10, fontFamily: MARU_GOTHIC_FONT, fontSize: 12 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center', padding: 10, borderTopWidth: 1 },
  moreText: { fontFamily: MARU_GOTHIC_FONT, fontSize: 14, fontWeight: FONT_WEIGHT_BOLD },
});

export default ScoreHistoryList;
