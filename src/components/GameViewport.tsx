import React, { createContext, type ReactNode, useContext, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { fitGameViewport } from '../domain/gameViewport';
import { getTheme } from '../theme';
import { ScreenEntryScope } from './ui/ScreenHeading';

const ViewportContext = createContext({ width: 0, height: 0 });
export const useGameViewport = () => useContext(ViewportContext);
export const useShortGameViewport = () => useGameViewport().height < 480;

export const GameViewport = ({ children, darkMode }: { children: ReactNode; darkMode: boolean }) => {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const theme = getTheme(darkMode);
  const usableWidth = Math.max(1, width - insets.left - insets.right);
  const usableHeight = Math.max(1, height - insets.top - insets.bottom);
  const stage = useMemo(() => fitGameViewport(usableWidth, usableHeight), [usableWidth, usableHeight]);
  return (
    <SafeAreaView style={[styles.frame, { backgroundColor: theme.surfaceMuted }]}>
      <View role="main" testID="game-viewport" style={[styles.stage, stage, { backgroundColor: theme.background }]}>
        <ViewportContext.Provider value={stage}>
          <ScreenEntryScope>{children}</ScreenEntryScope>
        </ViewportContext.Provider>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  frame: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  stage: { flexShrink: 1, maxWidth: '100%', maxHeight: '100%', overflow: 'hidden' },
});
