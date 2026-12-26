import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MARU_GOTHIC_FONT } from '../../constants/fonts';
import { INVALID_IDENTITY_NOTICE } from '../../constants/messages';
import { InvalidPlayerIdentityError } from '../../services/playerIdentityService';
import { loadPlayerBlocks, ModerationPersistenceError, PlayerDataChangedError, refreshPlayerBlocks, subscribeModerationChanges, unblockRankingPlayer, type PlayerBlock } from '../../services/moderationService';
import { InvalidPlayerDataRevisionError } from '../../services/playerDataRevision';
import { getTheme } from '../../theme';
import StatusBanner from '../ui/StatusBanner';

const BlockedPlayers = ({ darkMode }: { darkMode: boolean }) => {
  const [blocks, setBlocks] = useState<PlayerBlock[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false);
  const headingRef = useRef<Text>(null);
  const pendingFocus = useRef<{ blockId: string; element: Element } | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const theme = getTheme(darkMode);
  useEffect(() => {
    const pending = pendingFocus.current;
    if (Platform.OS !== 'web' || !pending || busy !== null) {return;}
    pendingFocus.current = null;
    if (document.activeElement !== document.body && document.activeElement !== pending.element) {return;}
    if (blocks.some((block) => block.id === pending.blockId) && pending.element instanceof HTMLElement && pending.element.isConnected) {
      pending.element.focus();
    } else {headingRef.current?.focus();}
  }, [blocks, busy]);
  useEffect(() => {
    let active = true;
    let generation = 0;
    const unsubscribe = subscribeModerationChanges(() => {
      const current = ++generation;
      void loadPlayerBlocks().then((result) => {
        if (active && current === generation) {setBlocks(result);}
      }).catch(() => {
        if (active && current === generation) {setError('ブロック一覧を読み込めませんでした。');}
      }).finally(() => {if (active && current === generation) {setLoading(false);}});
    });
    const current = ++generation;
    void refreshPlayerBlocks().then((result) => {if (active && current === generation) {setBlocks(result);}}).catch(async (refreshError: unknown) => {
      const cached = await loadPlayerBlocks().catch(() => []);
      if (active && current === generation) {
        setBlocks(cached);
        setError(refreshError instanceof InvalidPlayerIdentityError ? INVALID_IDENTITY_NOTICE : 'ブロック一覧を更新できませんでした。');
      }
    }).finally(() => {if (active && current === generation) {setLoading(false);}});
    return () => {active = false; unsubscribe();};
  }, [reload]);
  return (
    <View style={styles.section}>
      <Text ref={headingRef} {...(Platform.OS === 'web' ? { tabIndex: -1 as const } : {})}
        accessibilityRole="header" aria-level={2} style={[styles.heading, { color: theme.text }]}>ブロックしたプレイヤー</Text>
      {error && <>
        <StatusBanner message={error} darkMode={darkMode} />
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="ブロック一覧を再読み込み"
          accessibilityState={{ disabled: busy !== null }} disabled={busy !== null}
          onPress={() => {setError(''); setLoading(true); setReload((value) => value + 1);}}
          style={[styles.button, styles.retry, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
          <Text style={{ color: theme.text }}>再読み込み</Text>
        </TouchableOpacity>
      </>}
      {loading ? <Text style={{ color: theme.textMuted }}>読み込み中</Text>
        : blocks.length === 0 ? !error && <Text style={{ color: theme.textMuted }}>ブロックしているプレイヤーはいません。</Text>
          : blocks.map((block) => (
            <View key={block.id} style={[styles.row, { borderBottomColor: theme.border }]}>
              <Text style={[styles.name, { color: theme.text }]}>{block.playerName}</Text>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${block.playerName}のブロックを解除`}
                accessibilityState={{ disabled: busy !== null, busy: busy === block.id }} disabled={busy !== null}
                onPress={() => {
                  if (busyRef.current) {return;}
                  busyRef.current = true;
                  if (Platform.OS === 'web' && document.activeElement?.getAttribute('aria-label') === `${block.playerName}のブロックを解除`) {
                    pendingFocus.current = { blockId: block.id, element: document.activeElement };
                  }
                  setBusy(block.id); setError('');
                  void unblockRankingPlayer(block.id).then(setBlocks)
                    .catch((operationError: unknown) => {setError(operationError instanceof InvalidPlayerIdentityError
                      ? INVALID_IDENTITY_NOTICE
                      : operationError instanceof InvalidPlayerDataRevisionError
                      ? '端末の保存状態を確認できないため、操作できません。'
                      : operationError instanceof ModerationPersistenceError
                        ? 'サーバーでは処理されましたが、端末にブロック状態を保存できませんでした。'
                        : operationError instanceof PlayerDataChangedError
                        ? 'プレイヤーデータが削除されたため、操作を完了できませんでした。'
                        : 'ブロック解除の結果を確認できません。通信を確認し、一覧を開き直してください。');})
                    .finally(() => {busyRef.current = false; setBusy(null);});
                }} style={[styles.button, { borderColor: theme.border }]}>
                <Text style={{ color: theme.text }}>{busy === block.id ? '処理中...' : '解除'}</Text>
              </TouchableOpacity>
            </View>
          ))}
    </View>
  );
};
const styles = StyleSheet.create({
  section: { gap: 12 },
  heading: { fontFamily: MARU_GOTHIC_FONT, fontSize: 16, lineHeight: 24, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8 },
  name: { flex: 1, fontFamily: MARU_GOTHIC_FONT, fontSize: 14, lineHeight: 22 },
  button: { minWidth: 64, minHeight: 44, padding: 8, borderWidth: 1, borderRadius: 6, justifyContent: 'center', alignItems: 'center' },
  retry: { alignSelf: 'flex-start', paddingHorizontal: 12 },
});
export default BlockedPlayers;
