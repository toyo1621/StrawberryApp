import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useGameViewport } from '../GameViewport';
import { FONT_WEIGHT_BOLD, FONT_WEIGHT_SEMIBOLD, MARU_GOTHIC_FONT } from '../../constants/fonts';
import { ISLAND_REGION_OPTIONS } from '../../domain/islandRegions';
import { GAME_MODE_CONFIG } from '../../gameConfig';
import { getTheme } from '../../theme';
import { GameMode, IslandRegion } from '../../types';

type IslandRegionSelectorProps = {
  value: IslandRegion;
  onChange: (region: IslandRegion) => void;
  darkMode?: boolean;
  disabled?: boolean;
};

const IslandRegionSelector: React.FC<IslandRegionSelectorProps> = ({
  value,
  onChange,
  darkMode = false,
  disabled = false,
}) => {
  const theme = getTheme(darkMode);
  const { width } = useGameViewport();
  const compact = width < 480 || (width >= 760 && width < 850);
  const accent = GAME_MODE_CONFIG[GameMode.ISLAND].accent;

  return (
    <View role="group" style={styles.container} accessibilityLabel="島の出題エリア">
      <Text style={[styles.heading, { color: theme.text }]}>出題エリア</Text>
      <View style={styles.options}>
        {ISLAND_REGION_OPTIONS.map((option) => {
          const selected = value === option.value;
          const islandCount = option.count;
          const label = width < 360 && option.value === IslandRegion.HOKKAIDO_TOHOKU
            ? '北海道・\n東北' : option.label;

          return (
            <TouchableOpacity
              key={option.value}
              accessibilityRole="button"
              accessibilityLabel={`${option.label}を出題エリアに選択、${islandCount}島`}
              accessibilityState={{ selected, disabled }}
              aria-pressed={selected}
              disabled={disabled}
              onPress={() => onChange(option.value)}
              style={[
                styles.option,
                {
                  backgroundColor: selected ? accent : theme.surfaceMuted,
                  borderColor: selected ? accent : theme.border,
                },
              ]}
            >
              <Text style={[
                styles.label,
                compact && styles.labelCompact,
                { color: selected ? '#ffffff' : theme.text },
              ]}>
                {label}
              </Text>
              <Text style={[styles.count, { color: selected ? '#ffffff' : theme.textMuted }]}>
                {islandCount}島
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    gap: 8,
  },
  heading: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  options: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  option: {
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 4,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    flexBasis: '31%',
    flexGrow: 1,
  },
  label: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: FONT_WEIGHT_BOLD,
    textAlign: 'center',
  },
  labelCompact: {
    fontSize: 13,
    lineHeight: 18,
  },
  count: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: FONT_WEIGHT_SEMIBOLD,
  },
});

export default IslandRegionSelector;
