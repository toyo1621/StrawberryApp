import React, { createContext, type PropsWithChildren, type RefObject, useContext, useEffect, useRef } from 'react';
import { Platform, Text, type TextProps } from 'react-native';

type FocusTarget = { focus: () => void };
const ScreenEntryContext = createContext<RefObject<FocusTarget | null> | null>(null);

export const ScreenEntryScope = ({ children }: PropsWithChildren) => {
  const lastEntry = useRef<FocusTarget | null>(null);
  return <ScreenEntryContext.Provider value={lastEntry}>{children}</ScreenEntryContext.Provider>;
};

export const useScreenEntry = <T extends FocusTarget>() => {
  const previous = useContext(ScreenEntryContext);
  const ref = useRef<T>(null);
  useEffect(() => {
    const target = ref.current;
    if (Platform.OS !== 'web' || !target || !previous || previous.current === target) {return;}
    const firstScreen = previous.current === null;
    previous.current = target;
    if (!firstScreen) {target.focus();}
  }, [previous]);
  return ref;
};

const ScreenHeading = ({ children, style }: Pick<TextProps, 'children' | 'style'>) => {
  const ref = useScreenEntry<Text>();
  const webFocusProps = Platform.OS === 'web' ? { tabIndex: -1 as const } : {};
  return (
    <Text {...webFocusProps} ref={ref} accessibilityRole="header" aria-level={1} style={style}>
      {children}
    </Text>
  );
};

export default ScreenHeading;
