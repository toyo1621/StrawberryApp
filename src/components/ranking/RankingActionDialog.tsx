import React, { useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MARU_GOTHIC_FONT } from '../../constants/fonts';
import { INVALID_IDENTITY_NOTICE } from '../../constants/messages';
import { InvalidPlayerIdentityError } from '../../services/playerIdentityService';
import { blockRankingPlayer, ModerationPersistenceError, PlayerDataChangedError, REPORT_REASONS, reportRankingName, type ReportReason } from '../../services/moderationService';
import { InvalidPlayerDataRevisionError } from '../../services/playerDataRevision';
import { hasRankingsApi } from '../../services/rankingsApiClient';
import { getTheme } from '../../theme';
import type { RankingEntry } from '../../types';
import StatusBanner from '../ui/StatusBanner';
import AppDialog from '../ui/AppDialog';

type Props = { entry: RankingEntry; darkMode: boolean; onBlocked: () => void; onClose: () => void };

const RankingActionDialog = ({ entry, darkMode, onBlocked, onClose }: Props) => {
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<ReportReason>('offensive');
  const [focusedReason, setFocusedReason] = useState<ReportReason | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const theme = getTheme(darkMode);
  const close = () => {if (!busy) {onClose();}};
  const submit = async (action: 'report' | 'block') => {
    if (busyRef.current) {return;}
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      if (action === 'report') {
        await reportRankingName(entry.id, reason);
        setMessage('通報を受け付けました。運営が確認します。');
        setReporting(false);
      } else {
        await blockRankingPlayer(entry.id);
        onClose();
        onBlocked();
      }
    } catch (operationError) {
      setError(operationError instanceof InvalidPlayerIdentityError
        ? INVALID_IDENTITY_NOTICE
        : operationError instanceof InvalidPlayerDataRevisionError
        ? '端末の保存状態を確認できないため、操作できません。'
        : operationError instanceof ModerationPersistenceError
          ? 'サーバーでは処理されましたが、端末にブロック状態を保存できませんでした。'
          : operationError instanceof PlayerDataChangedError
          ? 'プレイヤーデータが削除されたため、操作を完了できませんでした。'
          : hasRankingsApi()
        ? action === 'block'
          ? 'ブロックの結果を確認できません。通信を確認し、設定のブロック一覧をご確認ください。'
          : '処理を完了できませんでした。通信状態を確認して、もう一度お試しください。'
        : '通報・ブロックにはオンラインランキングへの接続が必要です。');
    } finally {busyRef.current = false; setBusy(false);}
  };
  const actionButton = (label: string, onPress: () => void) => (
    <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy}
      onPress={onPress} style={[styles.action, { borderColor: theme.border, opacity: busy ? 0.6 : 1 }]}>
      <Text style={[styles.text, { color: theme.text }]}>{label}</Text>
    </TouchableOpacity>
  );
  const onReasonKeyDown = (event: React.KeyboardEvent<HTMLElement>, index: number) => {
    if (busy) {return;}
    if (event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) {setReason(REPORT_REASONS[index].value);}
      return;
    }
    const direction = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1
      : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (direction === 0) {return;}
    event.preventDefault();
    const next = (index + direction + REPORT_REASONS.length) % REPORT_REASONS.length;
    setReason(REPORT_REASONS[next].value);
    event.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };
  return (
    <AppDialog label="ランキングの操作" darkMode={darkMode} onClose={close} busy={busy}>
      <View style={styles.header}>
        <Text accessibilityRole="header" aria-level={2} style={[styles.title, { color: theme.text }]}>{reporting ? '名前を通報' : 'ランキングの操作'}</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="ランキングの操作を閉じる" disabled={busy} onPress={close} style={styles.iconButton}>
          <Text accessible={false} style={{ fontSize: 24, color: theme.text }}>×</Text>
        </TouchableOpacity>
      </View>
      <Text style={[styles.text, { color: theme.text }]}>{entry.playerName}</Text>
      {message && <StatusBanner message={message} tone="success" darkMode={darkMode} />}
      {error && <StatusBanner message={error} darkMode={darkMode} />}
      {reporting ? (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel="通報理由" style={styles.reasonGroup}>
            {REPORT_REASONS.map((item, index) => (
              <Pressable key={item.value} accessibilityRole="radio" accessibilityLabel={item.label}
                aria-checked={reason === item.value}
                accessibilityState={{ checked: reason === item.value, disabled: busy }} disabled={busy}
                {...(Platform.OS === 'web' ? { tabIndex: reason === item.value ? 0 as const : -1 as const,
                  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => onReasonKeyDown(event, index) } : {})}
                onFocus={() => setFocusedReason(item.value)} onBlur={() => setFocusedReason(null)}
                onPress={() => setReason(item.value)} style={[styles.action, { borderColor: reason === item.value || focusedReason === item.value ? theme.focus : theme.border,
                  borderWidth: focusedReason === item.value ? 3 : 1 }]}>
                <Text accessible={false} style={[styles.text, { color: theme.text }]}>{reason === item.value ? '◉' : '○'} {item.label}</Text>
              </Pressable>
            ))}
          </View>
          {actionButton(busy ? '送信中...' : '通報を送信', () => {void submit('report');})}
          {actionButton('戻る', () => setReporting(false))}
        </>
      ) : (
        <>
          {actionButton('名前を通報', () => setReporting(true))}
          {actionButton('このプレイヤーをブロック', () => {void submit('block');})}
        </>
      )}
    </AppDialog>
  );
};

const styles = StyleSheet.create({
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, fontFamily: MARU_GOTHIC_FONT, fontSize: 20, lineHeight: 28, fontWeight: '700' },
  text: { fontFamily: MARU_GOTHIC_FONT, fontSize: 15, lineHeight: 23, flexShrink: 1 },
  action: { minHeight: 48, borderWidth: 1, borderRadius: 6, padding: 12, justifyContent: 'center' },
  reasonGroup: { gap: 12 },
});
export default RankingActionDialog;
