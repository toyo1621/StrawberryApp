import React, { type PropsWithChildren, useLayoutEffect, useRef } from 'react';
import { Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { getTheme } from '../../theme';

const focusNextDialogControl = (event: React.KeyboardEvent<HTMLElement>) => {
  if (event.key !== 'Tab') {return;}
  const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
    'button, a[href], input, select, textarea, [tabindex]',
  )).filter((control) => !control.matches(':disabled, [tabindex="-1"]')
    && !control.closest('[aria-hidden="true"], [aria-disabled="true"]') && control.getClientRects().length > 0);
  if (controls.length === 0) {event.preventDefault(); return;}
  const current = controls.indexOf(document.activeElement as HTMLElement);
  const next = current < 0 ? (event.shiftKey ? controls.length - 1 : 0)
    : (current + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
  event.preventDefault();
  controls[next].focus();
};

const AppDialog = ({ label, darkMode, onClose, busy = false, children }: PropsWithChildren<{
  label: string;
  darkMode: boolean;
  onClose: () => void;
  busy?: boolean;
}>) => {
  const dialogRef = useRef<View>(null);
  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !busy || !dialogRef.current) {return;}
    const dialog = dialogRef.current as unknown as HTMLElement;
    if (document.activeElement === document.body || dialog.contains(document.activeElement)) {dialog.focus();}
  }, [busy]);
  return (
  <Modal visible transparent animationType="none" onRequestClose={onClose} accessibilityLabel={label}>
    <View style={styles.backdrop}>
      <View ref={dialogRef} {...(Platform.OS === 'web' ? { onKeyDown: focusNextDialogControl, tabIndex: -1 as const } : {})}
        style={[styles.dialog, { backgroundColor: getTheme(darkMode).surface }]}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </View>
    </View>
  </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 480, maxHeight: '90%', borderRadius: 8 },
  content: { padding: 20, gap: 12 },
});

export default AppDialog;
