import React, { useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  FONT_WEIGHT_BOLD,
  FONT_WEIGHT_SEMIBOLD,
  MARU_GOTHIC_FONT,
} from '../constants/fonts';
import {
  updateSettings,
  type AppSettings,
} from '../services/settingsService';
import { getTheme } from '../theme';
import StatusBanner from './ui/StatusBanner';
import ScreenHeading from './ui/ScreenHeading';
import BlockedPlayers from './ranking/BlockedPlayers';
import SettingsToggle from './ui/SettingsToggle';

type SettingsScreenProps = {
  onBack: () => void;
  onSettingsChanged?: (settings: AppSettings) => void | Promise<void>;
  settings: AppSettings;
};

const SettingsScreen: React.FC<SettingsScreenProps> = ({
  onBack,
  onSettingsChanged,
  settings,
}) => {
  const [savingKey, setSavingKey] = useState<keyof AppSettings | null>(null);
  const [error, setError] = useState('');
  const { darkMode } = settings;
  const theme = getTheme(darkMode);

  const persistSetting = async (
    key: keyof AppSettings,
    value: boolean,
    failureMessage: string,
  ): Promise<void> => {
    if (savingKey) {
      return;
    }
    setSavingKey(key);
    let relatedUpdateError: unknown;
    let relatedUpdateFailed = false;
    let cleanupBeforeEnableFailed = false;
    try {
      await updateSettings({ [key]: value }, {
        beforeWrite: async (current, next) => {
          if (!current.onlineRankingsEnabled && next.onlineRankingsEnabled) {
            try {await onSettingsChanged?.(current);} catch (error) {cleanupBeforeEnableFailed = true; throw error;}
          }
        },
        afterWrite: async (savedSettings) => {
          try {await onSettingsChanged?.(savedSettings);} catch (error) {relatedUpdateFailed = true; relatedUpdateError = error;}
        },
      });
      setError('');
    } catch (saveError) {
      console.error(`Failed to update ${key}:`, saveError);
      setError(cleanupBeforeEnableFailed
        ? '送信待ちを解除できなかったため、オンラインランキングを再開できませんでした。'
        : failureMessage);
      setSavingKey(null);
      return;
    }
    if (relatedUpdateFailed) {
      console.error(`Failed to apply related changes for ${key}:`, relatedUpdateError);
      setError(key === 'onlineRankingsEnabled' && !value
        ? '設定はオフにしましたが、送信待ちを解除できませんでした。'
        : '設定は保存しましたが、関連する端末データを更新できませんでした。');
    }
    setSavingKey(null);
  };

  const switchDisabled = savingKey !== null;

  return (
    <ScrollView
      style={[styles.scrollView, { backgroundColor: theme.background }]}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.surface, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <ScreenHeading style={[styles.title, { color: theme.text }]}>設定</ScreenHeading>

        {error && <StatusBanner message={error} onDismiss={() => setError('')} darkMode={darkMode} />}

        <View style={styles.content}>
          <View style={[styles.settingItem, { borderBottomColor: theme.border }]}>
            <View style={styles.settingCopy}>
              <Text style={[styles.settingTitle, { color: theme.text }]}>オンラインランキング</Text>
              <Text nativeID="ranking-setting-description" style={[styles.settingDescription, { color: theme.textMuted }]}>
                オフ時は新規送信を停止。送信待ちを解除し、公開済みの記録は残します。
              </Text>
            </View>
            <SettingsToggle
              label="オンラインランキングへ参加"
              hint="オフ時は新規送信を停止。送信待ちを解除し、公開済みの記録は残します。"
              descriptionId="ranking-setting-description"
              busy={savingKey === 'onlineRankingsEnabled'}
              disabled={switchDisabled}
              value={settings.onlineRankingsEnabled}
              onValueChange={(value) => persistSetting(
                'onlineRankingsEnabled',
                value,
                'オンラインランキング設定を保存できませんでした。',
              )}
              activeColor="#be185d"
            />
          </View>

          <View style={[styles.settingItem, { borderBottomColor: theme.border }]}>
            <View style={styles.settingCopy}>
              <Text style={[styles.settingTitle, { color: theme.text }]}>ダークモード</Text>
              <Text nativeID="dark-setting-description" style={[styles.settingDescription, { color: theme.textMuted }]}>画面を暗いテーマに変更します</Text>
            </View>
            <SettingsToggle
              label="ダークモード"
              hint="画面の配色を暗いテーマに切り替えます"
              descriptionId="dark-setting-description"
              busy={savingKey === 'darkMode'}
              disabled={switchDisabled}
              value={settings.darkMode}
              onValueChange={(value) => persistSetting(
                'darkMode',
                value,
                'ダークモード設定を保存できませんでした。',
              )}
              activeColor="#be185d"
            />
          </View>

          <View style={[styles.settingItem, { borderBottomColor: theme.border }]}>
            <View style={styles.settingCopy}>
              <Text style={[styles.settingTitle, { color: theme.text }]}>振動フィードバック</Text>
              <Text nativeID="haptics-setting-description" style={[styles.settingDescription, { color: theme.textMuted }]}>正誤を振動で知らせます</Text>
            </View>
            <SettingsToggle
              label="振動フィードバック"
              hint="正解と不正解を振動で知らせます"
              descriptionId="haptics-setting-description"
              busy={savingKey === 'hapticsEnabled'}
              disabled={switchDisabled}
              value={settings.hapticsEnabled}
              onValueChange={(value) => persistSetting(
                'hapticsEnabled',
                value,
                '振動設定を保存できませんでした。',
              )}
              activeColor="#2563eb"
            />
          </View>
        </View>

        <BlockedPlayers darkMode={darkMode} />
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="前の画面に戻る"
          onPress={onBack}
          style={[styles.backButton, { backgroundColor: theme.action }]}
        >
          <Text style={styles.backButtonText}>戻る</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 20,
  },
  surface: {
    width: '100%',
    maxWidth: 560,
    borderWidth: 1,
    borderRadius: 8,
    padding: 20,
    gap: 20,
  },
  title: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 28,
    lineHeight: 36,
    fontWeight: FONT_WEIGHT_BOLD,
    textAlign: 'center',
  },
  content: { width: '100%' },
  settingItem: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
  },
  settingCopy: { flex: 1 },
  settingTitle: {
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: FONT_WEIGHT_SEMIBOLD,
  },
  settingDescription: {
    marginTop: 3,
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 13,
    lineHeight: 19,
  },
  backButton: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backButtonText: {
    color: '#ffffff',
    fontFamily: MARU_GOTHIC_FONT,
    fontSize: 16,
    fontWeight: FONT_WEIGHT_BOLD,
  },
});

export default SettingsScreen;
