import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { FONT_WEIGHT_BOLD, MARU_GOTHIC_FONT } from '../constants/fonts';
import { getPlayerNameValidationError, normalizePlayerName } from '../domain/rankings';
import { GAME_MODE_CONFIG } from '../gameConfig';
import { savePlayerNameForRevision } from '../services/playerService';
import { useMyPageIdentity } from '../hooks/useMyPageIdentity';
import { fetchPlayerScoreHistory, PLAYER_HISTORY_FETCH_LIMIT, RankingDeletionUnavailableError, type PlayerHistoryResult } from '../services/rankingService';
import { InvalidPlayerHistoryError, LOCAL_HISTORY_LIMIT } from '../services/rankingLocalStore';
import { InvalidPlayerIdentityError } from '../services/playerIdentityService';
import { getTheme } from '../theme';
import { GameMode } from '../types';
import ModeSelector from './game/ModeSelector';
import StatusBanner from './ui/StatusBanner';
import ScreenHeading from './ui/ScreenHeading';
import AppDialog from './ui/AppDialog';
import MyPageNameEditor from './MyPageNameEditor';
import ScoreHistoryList from './ScoreHistoryList';

type MyPageScreenProps = {
  onBack: () => void;
  onNameChanged: (name: string) => void;
  onShowSettings?: () => void;
  onShowPrivacyPolicy?: () => void;
  onShowTermsOfService?: () => void;
  onDeleteData: () => Promise<number>;
  darkMode?: boolean;
};

const HISTORY_NOTICE: Record<PlayerHistoryResult['source'], string | null> = {
  remote: null,
  local: '端末に保存された履歴です。',
  unavailable: '公開履歴を確認できないため、端末の履歴を表示しています。',
  'invalid-identity': '公開記録の認証情報を読み取れないため、端末の履歴を表示しています。',
  'storage-unavailable': '端末の履歴を更新できません。一部の記録を表示できない可能性があります。',
};
const MyPageScreen: React.FC<MyPageScreenProps> = ({
  onBack,
  onNameChanged,
  onShowSettings,
  onShowPrivacyPolicy,
  onShowTermsOfService,
  onDeleteData,
  darkMode = false,
}) => {
  const [message, setMessage] = useState<{ text: string; tone: 'error' | 'success' } | null>(null);
  const [historyMode, setHistoryMode] = useState(GameMode.STRAWBERRY);
  const [historyResult, setHistoryResult] = useState<({ mode: GameMode } & PlayerHistoryResult) | null>(null);
  const historyRequest = useRef(0);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const [isDeletingData, setIsDeletingData] = useState(false);
  const deletingData = useRef(false);
  const { name, setName, isLoading, dataRevision } = useMyPageIdentity(() => {
    historyRequest.current += 1;
    setHistoryResult(null);
    setIsLoadingHistory(false);
    setMessage(null);
  }, () => setMessage({ text: '保存済みの名前を読み込めませんでした。', tone: 'error' }));
  const theme = getTheme(darkMode);
  const historyConfig = GAME_MODE_CONFIG[historyMode];
  const scoreHistory = historyResult?.mode === historyMode ? historyResult.entries : null;
  const historyNotice = historyResult?.mode === historyMode ? HISTORY_NOTICE[historyResult.source] : null;
  const accent = darkMode ? historyConfig.accentDark : historyConfig.accent;
  const nameError = message?.tone === 'error' && message.text === getPlayerNameValidationError(name);

  useEffect(() => () => {historyRequest.current += 1;}, []);

  const loadScoreHistory = async (mode: GameMode = historyMode) => {
    const request = ++historyRequest.current;
    setIsLoadingHistory(true);
    setHistoryResult(null);
    setMessage(null);
    try {
      const history = await fetchPlayerScoreHistory(GAME_MODE_CONFIG[mode].apiType);
      if (request === historyRequest.current) {setHistoryResult({ mode, ...history });}
    } catch (error) {
      if (request === historyRequest.current) {
        setMessage({ text: error instanceof InvalidPlayerHistoryError
          ? '端末のスコア履歴を読み込めません。保存データは変更せず保持しています。'
          : 'スコア履歴を読み込めませんでした。', tone: 'error' });
      }
    } finally {
      if (request === historyRequest.current) {setIsLoadingHistory(false);}
    }
  };

  const handleSave = async () => {
    const normalizedName = normalizePlayerName(name);
    const validationError = getPlayerNameValidationError(normalizedName);
    if (validationError) {
      setMessage({ text: validationError, tone: 'error' });
      return;
    }

    try {
      const revision = dataRevision.current;
      if (revision === null || !await savePlayerNameForRevision(normalizedName, '', revision)) {
        throw new Error('Player data revision is unavailable or changed.');
      }
      if (dataRevision.current !== revision) {return;}
      setName(normalizedName);
      onNameChanged(normalizedName);
      setMessage({ text: 'プレイヤー名を保存しました。', tone: 'success' });
    } catch {
      setMessage({ text: 'プレイヤー名を保存できませんでした。', tone: 'error' });
    }
  };

  const handleOpenContactForm = async () => {
    const url = 'https://forms.gle/yqPN2tyeFfXdH4nR9';
    try {
      if (!(await Linking.canOpenURL(url))) {
        throw new Error('Unsupported URL');
      }
      await Linking.openURL(url);
    } catch {
      setMessage({ text: 'お問い合わせフォームを開けませんでした。', tone: 'error' });
    }
  };

  const cancelDeletion = () => {
    if (!deletingData.current) {setShowDeleteConfirmation(false);}
  };

  const handleDeleteData = async () => {
    if (deletingData.current) {return;}
    deletingData.current = true;
    setIsDeletingData(true);
    setMessage(null);
    try {
      await onDeleteData();
    } catch (error) {
      console.error('Failed to delete player data:', error);
      setMessage({
        text: error instanceof InvalidPlayerIdentityError
          ? '公開記録の認証情報を読み取れないため、データを削除できません。運営にお問い合わせください。'
          : error instanceof RankingDeletionUnavailableError
          ? '公開ランキングの接続先が設定されていないため、データを削除できません。運営にお問い合わせください。'
          : '一部のデータを削除できなかった可能性があります。通信と端末の保存状態を確認し、もう一度お試しください。',
        tone: 'error',
      });
      setShowDeleteConfirmation(false);
    } finally {
      deletingData.current = false;
      setIsDeletingData(false);
    }
  };

  if (isLoading) {
    return (
      <View style={[styles.loadingScreen, { backgroundColor: theme.background }]}>
        <ActivityIndicator accessibilityLabel="マイページを読み込み中" color={theme.focus} />
        <Text accessibilityLiveRegion="polite" style={[styles.loadingText, { color: theme.textMuted }]}>読み込み中</Text>
      </View>
    );
  }

  const menuItems = [
    { label: '設定', onPress: onShowSettings },
    { label: 'プライバシーポリシー', onPress: onShowPrivacyPolicy },
    { label: '利用規約', onPress: onShowTermsOfService },
  ].filter((item): item is { label: string; onPress: () => void } => Boolean(item.onPress));

  return (
    <ScrollView
      style={[styles.scrollView, { backgroundColor: theme.background }]}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.surface, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <ScreenHeading style={[styles.title, { color: theme.text }]}>マイページ</ScreenHeading>

        {message && (
          <StatusBanner
            message={message.text}
            tone={message.tone}
            onDismiss={() => setMessage(null)}
            darkMode={darkMode}
            nativeID={nameError ? 'my-page-name-error' : undefined}
          />
        )}

        <MyPageNameEditor name={name} hasError={nameError} darkMode={darkMode} onSave={handleSave}
          onChange={(value) => {setName(value); if (nameError) {setMessage(null);}}} />

        <View style={styles.section}>
          <Text accessibilityRole="header" aria-level={2} style={[styles.sectionTitle, { color: theme.text }]}>データ管理</Text>
          <Text style={[styles.bodyText, { color: theme.textMuted }]}>
            この端末から登録した公開スコア、プレイヤー名、設定、保存待ちスコアを削除します。
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="プレイヤーデータの削除確認を開く"
            onPress={() => setShowDeleteConfirmation(true)}
            style={[styles.outlineButton, { borderColor: theme.danger }]}
          >
            <Text style={[styles.outlineButtonText, { color: theme.danger }]}>プレイヤーデータを削除</Text>
          </TouchableOpacity>
          {showDeleteConfirmation && (
            <AppDialog label="プレイヤーデータの削除確認" darkMode={darkMode} onClose={cancelDeletion}>
              <Text accessibilityRole="header" aria-level={2} style={[styles.sectionTitle, { color: theme.text }]}>プレイヤーデータを削除</Text>
              <Text accessibilityRole="alert" style={[styles.confirmationText, { color: theme.danger }]}>この操作は元に戻せません。削除しますか？</Text>
              <Text style={[styles.bodyText, { color: theme.textMuted }]}>削除後、オンラインランキングの設定は初期値のオンに戻ります。</Text>
              <View style={styles.confirmationActions}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="データ削除をキャンセル"
                  disabled={isDeletingData}
                  onPress={cancelDeletion}
                  style={[styles.confirmationButton, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}
                >
                  <Text style={[styles.outlineButtonText, { color: theme.text }]}>キャンセル</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="すべてのプレイヤーデータを削除"
                  accessibilityState={{ disabled: isDeletingData, busy: isDeletingData }}
                  disabled={isDeletingData}
                  onPress={handleDeleteData}
                  style={[styles.confirmationButton, styles.dangerButton]}
                >
                  <Text style={styles.dangerButtonText}>{isDeletingData ? '削除中' : '削除する'}</Text>
                </TouchableOpacity>
              </View>
            </AppDialog>
          )}
        </View>

        <View style={styles.section}>
          <Text accessibilityRole="header" aria-level={2} style={[styles.sectionTitle, { color: theme.text }]}>スコア履歴</Text>
          <ModeSelector
            value={historyMode}
            onChange={(mode) => {
              if (mode === historyMode) {return;}
              setHistoryMode(mode);
              if (historyResult || isLoadingHistory) {
                void loadScoreHistory(mode);
              }
            }}
            darkMode={darkMode}
          />
          <Text style={[styles.historyLimit, { color: theme.textMuted }]}>
            {`端末履歴は各モード通常${LOCAL_HISTORY_LIMIT}件までです。上限を超える新しいプレイは古い端末記録より優先します。既に${LOCAL_HISTORY_LIMIT}件を超えるデータは保護します。オンラインからは最新${PLAYER_HISTORY_FETCH_LIMIT}件を取得します。`}
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${historyConfig.shortLabel}モードのスコア履歴を表示`}
            accessibilityState={{ disabled: isLoadingHistory }}
            disabled={isLoadingHistory}
            onPress={() => loadScoreHistory()}
            style={[
              styles.outlineButton,
              { borderColor: accent },
              isLoadingHistory && styles.disabled,
            ]}
          >
            <Text style={[styles.outlineButtonText, { color: accent }]}>
              {isLoadingHistory ? '読み込み中' : '履歴を表示'}
            </Text>
          </TouchableOpacity>

          {scoreHistory && <ScoreHistoryList entries={scoreHistory} mode={historyMode} unit={historyConfig.unit}
            notice={historyNotice} accent={accent} theme={theme} />}
        </View>

        <View style={styles.section}>
          <Text accessibilityRole="header" aria-level={2} style={[styles.sectionTitle, { color: theme.text }]}>サポート</Text>
          <Text style={[styles.bodyText, { color: theme.textMuted }]}>お問い合わせはGoogleフォームで開きます。</Text>
          <TouchableOpacity
            accessibilityRole="link"
            accessibilityLabel="お問い合わせフォームを外部ブラウザで開く"
            onPress={handleOpenContactForm}
            style={[styles.outlineButton, { borderColor: theme.border }]}
          >
            <Text style={[styles.outlineButtonText, { color: theme.text }]}>お問い合わせ</Text>
          </TouchableOpacity>
          {menuItems.map((item) => (
            <TouchableOpacity
              key={item.label}
              accessibilityRole="button"
              accessibilityLabel={`${item.label}を開く`}
              onPress={item.onPress}
              style={[styles.menuButton, { borderBottomColor: theme.border }]}
            >
              <Text style={[styles.menuText, { color: theme.text }]}>{item.label}</Text>
              <Text accessible={false} style={[styles.menuArrow, { color: theme.textMuted }]}>›</Text>
            </TouchableOpacity>
          ))}
        </View>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="ホームに戻る"
          onPress={onBack}
          style={[styles.backButton, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}
        >
          <Text style={[styles.backButtonText, { color: theme.text }]}>ホームに戻る</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  loadingScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  loadingText: { fontFamily: MARU_GOTHIC_FONT, fontSize: 14 },
  scrollView: { flex: 1 },
  scrollContent: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 16, paddingVertical: 20 },
  surface: {
    width: '100%',
    maxWidth: 560,
    borderWidth: 1,
    borderRadius: 8,
    padding: 20,
    gap: 22,
  },
  title: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 28,
    lineHeight: 36,
    fontWeight: FONT_WEIGHT_BOLD,
    textAlign: 'center',
  },
  section: { width: '100%', gap: 10 },
  sectionTitle: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 19,
    lineHeight: 26,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  bodyText: { fontFamily: MARU_GOTHIC_FONT, fontSize: 14, lineHeight: 20 },
  confirmationText: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT_BOLD,
  },
  confirmationActions: { flexDirection: 'row', gap: 10 },
  confirmationButton: {
    flex: 1,
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  dangerButton: { backgroundColor: '#b91c1c', borderColor: '#b91c1c' },
  dangerButtonText: { color: '#ffffff', fontFamily: MARU_GOTHIC_FONT, fontSize: 14, fontWeight: FONT_WEIGHT_BOLD },
  outlineButton: {
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  outlineButtonText: { fontFamily: MARU_GOTHIC_FONT, fontSize: 14, fontWeight: FONT_WEIGHT_BOLD },
  disabled: { opacity: 0.45 },
  historyLimit: { fontFamily: MARU_GOTHIC_FONT, fontSize: 13, lineHeight: 19 },
  menuButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  menuText: { fontFamily: MARU_GOTHIC_FONT, fontSize: 15, fontWeight: FONT_WEIGHT_BOLD },
  menuArrow: { fontSize: 26, lineHeight: 30 },
  backButton: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backButtonText: { fontFamily: MARU_GOTHIC_FONT, fontSize: 15, fontWeight: FONT_WEIGHT_BOLD },
});

export default MyPageScreen;
