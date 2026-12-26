import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, View } from 'react-native';

type Props = {
  label: string;
  hint: string;
  descriptionId: string;
  value: boolean;
  disabled: boolean;
  busy: boolean;
  activeColor: string;
  onValueChange: (value: boolean) => void;
};

const SettingsToggle = ({ label, hint, descriptionId, value, disabled, busy, activeColor, onValueChange }: Props) => {
  const [focused, setFocused] = useState(false);
  if (Platform.OS !== 'web') {
    return <Switch accessibilityLabel={label} accessibilityHint={hint}
      accessibilityState={{ disabled, busy }} disabled={disabled} value={value} onValueChange={onValueChange}
      trackColor={{ false: '#6b7280', true: activeColor }} thumbColor="#ffffff" />;
  }
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled, busy }}
      {...{ 'aria-describedby': descriptionId, 'aria-checked': value, 'aria-busy': busy,
        onKeyDown: (event: React.KeyboardEvent) => {
          if (event.key === ' ') {
            event.preventDefault();
            if (!disabled && !event.repeat) {onValueChange(!value);}
          }
        } }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={[styles.target, focused && styles.focused, disabled && styles.disabled]}
    >
      <View aria-hidden style={[styles.track, { backgroundColor: value ? activeColor : '#6b7280',
        justifyContent: value ? 'flex-end' : 'flex-start' }]}>
        <View style={styles.thumb} />
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  target: { width: 48, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  focused: { borderWidth: 2, borderColor: '#1d4ed8' },
  disabled: { opacity: 0.6 },
  track: { width: 40, height: 20, borderRadius: 10, flexDirection: 'row', alignItems: 'center', padding: 1 },
  thumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#ffffff' },
});

export default SettingsToggle;
