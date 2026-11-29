import Feather from '@expo/vector-icons/Feather';
import type { Href } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  LayoutAnimation,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { callDeepSeekChat } from '@/ai/deepseek-client';
import {
  getAiPreferences,
  getDeepSeekApiKey,
  saveAiPreferences,
  saveDeepSeekApiKey,
  type ReasoningEffort,
} from '@/ai/settings-store';
import { TabPageHeader } from '@/components/layout/TabPageHeader';
import { LibraryRemindersModal } from '@/components/reminders/LibraryRemindersModal';
import { formatReminderScheduleSummary } from '@/components/reminders/RemindersConfigPanel';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  type SegmentedTabOption,
  SlidingSegmentedBar,
} from '@/components/ui/SlidingSegmentedBar';
import type { ThemeTokens } from '@/constants/design-tokens';
import { readAtRevision, useRepository } from '@/context/omni-context';
import { useReminders } from '@/context/reminder-context';
import { type ThemeMode, useTheme, useThemedStyles } from '@/context/theme-context';
import type { SnapshotUndoImpact } from '@/db/models';
import {
  exportBackupBundleToDevice,
  getLastBackupAt,
  pickBackupBundleFromDevice,
  saveLastBackupAt,
} from '@/engine/backup-io';
import { cleanupOrphanedImages } from '@/engine/image-storage';
import { useSafeNavigation } from '@/utils/navigation';

const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  low: '快速',
  high: '均衡',
  max: '深度',
};

const THEME_OPTIONS: SegmentedTabOption[] = [
  { key: 'system', label: '跟随系统', icon: 'smartphone' },
  { key: 'light', label: '浅色', icon: 'sun' },
  { key: 'dark', label: '深色', icon: 'moon' },
];

const THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];

export default function SettingsScreen() {
  const nav = useSafeNavigation();
  const { repo, libraries, revision, hasApiKey, refreshApiKeyState } = useRepository();
  const { rules, toggleRuleEnabled } = useReminders();
  const { colors, themeMode, setThemeMode } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [reminderModalState, setReminderModalState] = useState<{
    visible: boolean;
    defaultCreateOpen?: boolean;
    initialEditRuleId?: string | null;
  }>({ visible: false });

  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com');
  const [effort, setEffort] = useState<ReasoningEffort>('high');
  const [enableWebEnrich, setEnableWebEnrich] = useState(true);

  const [aiExpanded, setAiExpanded] = useState(false);
  const [showAdvancedUrl, setShowAdvancedUrl] = useState(false);
  const [showAllSnapshots, setShowAllSnapshots] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<number | null>(null);
  const [nowTs, setNowTs] = useState(() => Date.now());

  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pendingUndo, setPendingUndo] = useState<{
    snapshotId: string;
    impact: SnapshotUndoImpact;
  } | null>(null);

  useEffect(() => {
    (async () => {
      const [k, prefs, backupTs] = await Promise.all([
        getDeepSeekApiKey(),
        getAiPreferences(),
        getLastBackupAt(),
      ]);
      setApiKey(k);
      setBaseUrl(prefs.baseUrl);
      setEffort(prefs.architectEffort);
      setEnableWebEnrich(prefs.enableWebEnrich);
      setLastBackupAt(backupTs);
      setNowTs(Date.now());
      setAiExpanded(!k);
    })();
  }, []);

  const snapshots = useMemo(
    () => readAtRevision(repo, revision, (r) => r.listSnapshots(), []),
    [repo, revision]
  );
  const enabledLibraries = useMemo(() => libraries.filter((l) => l.isEnabled), [libraries]);
  const enabledCount = enabledLibraries.length;
  const timelinePostCount = useMemo(
    () =>
      readAtRevision(repo, revision, (r) => r.getTimelineSummaryStats().totalCount, 0),
    [repo, revision]
  );
  const totalEntryCount = useMemo(
    () => enabledLibraries.reduce((sum, l) => sum + l.entryCount, 0),
    [enabledLibraries]
  );
  const visibleSnapshots = showAllSnapshots ? snapshots : snapshots.slice(0, 3);
  const activeThemeIndex = Math.max(0, THEME_MODES.indexOf(themeMode));

  const handleSelectEffort = (nextEffort: ReasoningEffort) => {
    setEffort(nextEffort);
    void saveAiPreferences({ architectEffort: nextEffort });
  };

  const handleToggleWebEnrich = (nextVal: boolean) => {
    setEnableWebEnrich(nextVal);
    void saveAiPreferences({ enableWebEnrich: nextVal });
  };

  const handleSaveConfig = async () => {
    await saveDeepSeekApiKey(apiKey);
    await saveAiPreferences({
      baseUrl: baseUrl.trim() || 'https://api.deepseek.com',
      model: 'deepseek-flash',
      architectEffort: effort,
      enableWebEnrich,
    });
    await refreshApiKeyState();
    setFeedback({ type: 'ok', text: '设置已保存在本机' });
    if (apiKey.trim()) {
      setAiExpanded(false);
    }
  };

  const handleTestApi = async () => {
    try {
      setTesting(true);
      setFeedback(null);
      await saveDeepSeekApiKey(apiKey);
      await saveAiPreferences({
        baseUrl: baseUrl.trim() || 'https://api.deepseek.com',
        model: 'deepseek-flash',
        architectEffort: effort,
        enableWebEnrich,
      });
      await refreshApiKeyState();

      const { message } = await callDeepSeekChat({
        thinking: false,
        maxTokens: 32,
        messages: [{ role: 'user', content: '请回复：连接成功' }],
      });
      setFeedback({
        type: 'ok',
        text: `连接正常：${message.content?.trim() || 'OK'}`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleRequestUndo = (snapshotId: string) => {
    if (!repo) return;
    try {
      const impact = repo.describeSnapshotUndoImpact(snapshotId);
      setPendingUndo({ snapshotId, impact });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleConfirmUndo = () => {
    if (!repo || !pendingUndo) return;
    const { snapshotId } = pendingUndo;
    setPendingUndo(null);
    try {
      repo.undoSnapshot(snapshotId);
      setFeedback({ type: 'ok', text: '已撤销该操作' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleExportJson = async () => {
    if (!repo) return;
    try {
      const bundle = repo.exportBackupBundle();
      const result = await exportBackupBundleToDevice(bundle);
      await saveLastBackupAt(result.exportedAt);
      setLastBackupAt(result.exportedAt);
      setNowTs(result.exportedAt);
      setFeedback({ type: 'ok', text: result.message });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleImportJson = async () => {
    if (!repo) return;
    try {
      const parsed = await pickBackupBundleFromDevice();
      if (!parsed) return;
      repo.importBackupBundle(parsed);
      cleanupOrphanedImages(repo.collectReferencedImagePaths());
      setFeedback({
        type: 'ok',
        text: `已恢复 ${parsed.libraries.length} 个分类、${parsed.entries.length} 条记录、${parsed.timelinePosts.length} 条日常动态`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const backupAgeDays = lastBackupAt
    ? Math.max(0, Math.floor((nowTs - lastBackupAt) / 86_400_000))
    : null;
  const needsBackupHint =
    (totalEntryCount > 0 || timelinePostCount > 0) &&
    (backupAgeDays === null || backupAgeDays >= 14);
  const backupStatusLabel =
    backupAgeDays === null
      ? '尚未备份'
      : backupAgeDays === 0
        ? '今天已备份'
        : `${backupAgeDays}天前`;

  return (
    <View style={styles.safeArea}>
      <TabPageHeader
        title="设置"
        subtitle={hasApiKey ? '数据仅存本机 · 助手已连接' : '数据仅存本机 · 离线可用'}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        {feedback ? (
          <View
            style={[
              styles.banner,
              {
                backgroundColor:
                  feedback.type === 'ok' ? colors.successSoft : colors.dangerSoft,
              },
            ]}
          >
            <Text
              style={{
                flex: 1,
                fontSize: 13,
                fontWeight: '700',
                color: feedback.type === 'ok' ? colors.success : colors.danger,
              }}
            >
              {feedback.text}
            </Text>
            <Pressable hitSlop={8} onPress={() => setFeedback(null)}>
              <Feather
                name="x"
                size={15}
                color={feedback.type === 'ok' ? colors.success : colors.danger}
              />
            </Pressable>
          </View>
        ) : null}

        {/* 1. 本地数据概览（点击可跳转对应页面） */}
        <View style={styles.summaryCard}>
          <View style={styles.summaryRow}>
            <Pressable
              onPress={() => nav.push('/settings/categories' as Href)}
              accessibilityRole="button"
              accessibilityLabel="查看并管理已启用分类"
              style={({ pressed }) => [styles.summaryCol, pressed && { opacity: 0.72 }]}
            >
              <Text style={styles.summaryNum}>{enabledCount}</Text>
              <Text style={styles.summaryLabel}>已启用分类</Text>
            </Pressable>
            <View style={styles.summaryDivider} />
            <Pressable
              onPress={() => nav.navigate('/(tabs)' as Href)}
              accessibilityRole="button"
              accessibilityLabel="查看日常动态"
              style={({ pressed }) => [styles.summaryCol, pressed && { opacity: 0.72 }]}
            >
              <Text style={styles.summaryNum}>{timelinePostCount}</Text>
              <Text style={styles.summaryLabel}>日常动态</Text>
            </Pressable>
            <View style={styles.summaryDivider} />
            <Pressable
              onPress={() => nav.navigate('/(tabs)/topics' as Href)}
              accessibilityRole="button"
              accessibilityLabel="查看专题记录"
              style={({ pressed }) => [styles.summaryCol, pressed && { opacity: 0.72 }]}
            >
              <Text style={styles.summaryNum}>{totalEntryCount}</Text>
              <Text style={styles.summaryLabel}>专题记录</Text>
            </Pressable>
          </View>
        </View>

        {/* 2. 外观与主题切换 */}
        <Text style={styles.groupHeading}>外观</Text>
        <View style={styles.themeCard}>
          <SlidingSegmentedBar
            items={THEME_OPTIONS}
            activeIndex={activeThemeIndex}
            onSelect={(idx) => {
              const target = THEME_MODES[idx];
              if (target) setThemeMode(target);
            }}
            style={styles.themeBar}
          />
        </View>

        {/* 3. 智能助手连接 */}
        <Text style={styles.groupHeading}>智能助手</Text>
        <View style={styles.groupCard}>
          <Pressable
            onPress={() => {
              LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
              setAiExpanded((v) => !v);
            }}
            style={({ pressed }) => [styles.listRow, pressed && { opacity: 0.78 }]}
          >
            <View
              style={[
                styles.rowIconWrap,
                { backgroundColor: hasApiKey ? colors.brandSoft : colors.warningSoft },
              ]}
            >
              <Feather
                name="key"
                size={16}
                color={hasApiKey ? colors.brand : colors.warning}
              />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={styles.titleWithDot}>
                <Text style={styles.rowTitle}>DeepSeek 连接</Text>
                <View
                  style={[
                    styles.statusPill,
                    { backgroundColor: hasApiKey ? colors.successSoft : colors.warningSoft },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      { color: hasApiKey ? colors.success : colors.warning },
                    ]}
                  >
                    {hasApiKey ? '已连接' : '未配置'}
                  </Text>
                </View>
              </View>
              <Text style={styles.rowSub}>
                {hasApiKey
                  ? `定制深度：${EFFORT_LABELS[effort]} · ${enableWebEnrich ? '已开联网补充' : '关闭联网补充'}`
                  : '填入 API Key 开启日常自动整理、识图与定制'}
              </Text>
            </View>
            <Feather
              name={aiExpanded ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={colors.inkMuted}
            />
          </Pressable>

          {aiExpanded ? (
            <View style={styles.expandedForm}>
              <Text style={styles.label}>API Key（仅存于本机）</Text>
              <View style={styles.keyInputRow}>
                <TextInput
                  value={apiKey}
                  onChangeText={setApiKey}
                  secureTextEntry={!showKey}
                  autoCapitalize="none"
                  placeholder="输入 sk-... 密钥"
                  placeholderTextColor={colors.inkMuted}
                  style={[styles.input, { flex: 1 }]}
                />
                <Pressable onPress={() => setShowKey((s) => !s)} style={styles.eyeBtn}>
                  <Feather
                    name={showKey ? 'eye-off' : 'eye'}
                    size={17}
                    color={colors.inkSecondary}
                  />
                </Pressable>
              </View>

              <View style={{ gap: 2 }}>
                <Text style={styles.label}>AI 定制思考深度</Text>
                <Text style={styles.rowSub}>点击立即生效，用于分类结构设计与字段视图定制</Text>
              </View>
              <View style={styles.effortRow}>
                {(['low', 'high', 'max'] as ReasoningEffort[]).map((lv) => {
                  const active = effort === lv;
                  return (
                    <Pressable
                      key={lv}
                      onPress={() => handleSelectEffort(lv)}
                      style={[styles.effortChip, active && styles.effortChipActive]}
                    >
                      <Text style={[styles.effortText, active && styles.effortTextActive]}>
                        {lv === 'low' ? '快速' : lv === 'high' ? '均衡（推荐）' : '深度'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.switchRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.switchTitle}>联网补充</Text>
                  <Text style={styles.rowSub}>
                    开启后，在日常自动整理中遇到链接或需要补全资料时联网查询
                  </Text>
                </View>
                <Switch
                  value={enableWebEnrich}
                  onValueChange={handleToggleWebEnrich}
                  trackColor={{ false: colors.borderStrong, true: colors.brand }}
                />
              </View>

              <Pressable
                onPress={() => {
                  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                  setShowAdvancedUrl((v) => !v);
                }}
                style={styles.advancedToggle}
              >
                <Text style={styles.advancedToggleText}>
                  {showAdvancedUrl ? '收起高级选项' : '自定义接口地址（高级）'}
                </Text>
                <Feather
                  name={showAdvancedUrl ? 'chevron-up' : 'chevron-down'}
                  size={14}
                  color={colors.inkMuted}
                />
              </Pressable>

              {showAdvancedUrl ? (
                <TextInput
                  value={baseUrl}
                  onChangeText={setBaseUrl}
                  autoCapitalize="none"
                  placeholder="https://api.deepseek.com"
                  placeholderTextColor={colors.inkMuted}
                  style={styles.input}
                />
              ) : null}

              <View style={styles.btnRow}>
                <Pressable onPress={handleSaveConfig} style={styles.saveBtn}>
                  <Text style={styles.saveBtnText}>保存密钥</Text>
                </Pressable>
                <Pressable
                  disabled={testing}
                  onPress={handleTestApi}
                  style={[styles.testBtn, testing && { opacity: 0.5 }]}
                >
                  {testing ? (
                    <ActivityIndicator size="small" color={colors.brand} />
                  ) : (
                    <Feather name="check-circle" size={14} color={colors.brand} />
                  )}
                  <Text style={styles.testBtnText}>测试连接</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>

        {/* 4. 提醒与激励汇总 */}
        <Text style={styles.groupHeading}>提醒与激励</Text>
        <View style={styles.groupCard}>
          {rules.map((rule, idx) => (
            <React.Fragment key={rule.id}>
              {idx > 0 ? <View style={styles.rowDivider} /> : null}
              <View style={styles.listRow}>
                <Pressable
                  onPress={() =>
                    setReminderModalState({
                      visible: true,
                      defaultCreateOpen: false,
                      initialEditRuleId: rule.id,
                    })
                  }
                  style={({ pressed }) => [
                    styles.reminderTapArea,
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <View
                    style={[
                      styles.rowIconWrap,
                      {
                        backgroundColor: rule.isEnabled
                          ? colors.brandSoft
                          : colors.bgSubtle,
                      },
                    ]}
                  >
                    <Feather
                      name={rule.mode === 'ai_prompt' ? 'cpu' : 'bell'}
                      size={16}
                      color={rule.isEnabled ? colors.brand : colors.inkMuted}
                    />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {rule.libraryIcon ? `${rule.libraryIcon} ` : '✨ '}
                      {rule.title}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {rule.libraryName ?? '日常通用日程'} ·{' '}
                      {formatReminderScheduleSummary(rule)} ·{' '}
                      {rule.mode === 'ai_prompt' ? 'AI 分析提醒' : '快捷打卡'}
                    </Text>
                  </View>
                </Pressable>
                <Switch
                  value={rule.isEnabled}
                  onValueChange={(nextVal) => void toggleRuleEnabled(rule.id, nextVal)}
                  trackColor={{ false: colors.borderStrong, true: colors.brand }}
                />
              </View>
            </React.Fragment>
          ))}

          {rules.length > 0 ? <View style={styles.rowDivider} /> : null}

          <Pressable
            onPress={() =>
              setReminderModalState({
                visible: true,
                defaultCreateOpen: true,
                initialEditRuleId: null,
              })
            }
            style={({ pressed }) => [styles.listRow, pressed && { opacity: 0.78 }]}
          >
            <View style={[styles.rowIconWrap, { backgroundColor: colors.brandSoft }]}>
              <Feather name="plus" size={16} color={colors.brand} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.rowTitle}>新建日程 / 打卡提醒</Text>
              <Text style={styles.rowSub}>
                为专题设置定期打卡激励，或让 AI 检查今日日程与学习计划
              </Text>
            </View>
            <Feather name="chevron-right" size={18} color={colors.inkMuted} />
          </Pressable>
        </View>

        {/* 5. 最近操作记录 */}
        <Text style={styles.groupHeading}>最近操作记录</Text>
        <View style={styles.groupCard}>
          {snapshots.length === 0 ? (
            <View style={styles.emptySnapRow}>
              <Feather name="rotate-ccw" size={15} color={colors.inkMuted} />
              <Text style={styles.rowSub}>暂无操作记录</Text>
            </View>
          ) : (
            <>
              {visibleSnapshots.map((snap, idx) => (
                <View key={snap.id} style={[styles.snapRow, idx === 0 && { borderTopWidth: 0 }]}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.snapTitle} numberOfLines={1}>
                      {snap.actionSummary}
                    </Text>
                    <Text style={styles.snapTime}>
                      {new Date(snap.createdAt).toLocaleString('zh-CN')}
                    </Text>
                  </View>
                  {snap.undone ? (
                    <Text style={styles.undoneTag}>已撤销</Text>
                  ) : (
                    <Pressable onPress={() => handleRequestUndo(snap.id)} style={styles.undoBtn}>
                      <Text style={styles.undoBtnText}>撤销</Text>
                    </Pressable>
                  )}
                </View>
              ))}

              {snapshots.length > 3 ? (
                <Pressable
                  onPress={() => {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setShowAllSnapshots((v) => !v);
                  }}
                  style={({ pressed }) => [styles.expandListBtn, pressed && { opacity: 0.7 }]}
                >
                  <Text style={styles.expandListText}>
                    {showAllSnapshots ? '收起部分记录' : `查看全部 (${snapshots.length})`}
                  </Text>
                </Pressable>
              ) : null}
            </>
          )}
        </View>

        {/* 5. 数据与备份 */}
        <Text style={styles.groupHeading}>数据与备份</Text>
        <View style={styles.groupCard}>
          <Pressable
            onPress={handleExportJson}
            style={({ pressed }) => [styles.listRow, pressed && { opacity: 0.78 }]}
          >
            <View style={[styles.rowIconWrap, { backgroundColor: colors.brandSoft }]}>
              <Feather name="download" size={16} color={colors.brand} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={styles.titleWithDot}>
                <Text style={styles.rowTitle}>导出完整备份</Text>
                <View
                  style={[
                    styles.statusPill,
                    {
                      backgroundColor: needsBackupHint
                        ? colors.warningSoft
                        : colors.successSoft,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      { color: needsBackupHint ? colors.warning : colors.success },
                    ]}
                  >
                    {backupStatusLabel}
                  </Text>
                </View>
              </View>
              <Text style={styles.rowSub}>
                {needsBackupHint
                  ? '建议定期导出 JSON 备份，防止更换设备或卸载丢数据'
                  : '将所有日常动态、分类记录和统计打包留存'}
              </Text>
            </View>
            <Feather name="chevron-right" size={18} color={colors.inkMuted} />
          </Pressable>

          <View style={styles.rowDivider} />

          <Pressable
            onPress={handleImportJson}
            style={({ pressed }) => [styles.listRow, pressed && { opacity: 0.78 }]}
          >
            <View style={[styles.rowIconWrap, { backgroundColor: colors.infoSoft }]}>
              <Feather name="upload" size={16} color={colors.info} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.rowTitle}>从备份恢复</Text>
              <Text style={styles.rowSub}>选择之前导出的 JSON 备份文件恢复</Text>
            </View>
            <Feather name="chevron-right" size={18} color={colors.inkMuted} />
          </Pressable>
        </View>

        <Text style={styles.versionFoot}>拾录 Folio v2.0 · 纯本地离线日常记录</Text>
      </ScrollView>

      <ConfirmDialog
        visible={Boolean(pendingUndo)}
        title="确认撤销此操作？"
        summary={pendingUndo?.impact.summary}
        description={pendingUndo?.impact.warningText}
        descriptionTone="warning"
        confirmLabel="确认撤销"
        onCancel={() => setPendingUndo(null)}
        onConfirm={handleConfirmUndo}
      />

      <LibraryRemindersModal
        visible={reminderModalState.visible}
        defaultCreateOpen={reminderModalState.defaultCreateOpen}
        initialEditRuleId={reminderModalState.initialEditRuleId}
        onClose={() => setReminderModalState({ visible: false })}
      />
    </View>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: colors.bgCanvas,
    },
    scroll: {
      flex: 1,
    },
    container: {
      width: '100%',
      maxWidth: 880,
      alignSelf: 'center',
      paddingHorizontal: 18,
      paddingTop: 4,
      paddingBottom: 40,
      gap: 12,
    },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 14,
    },
    summaryCard: {
      backgroundColor: colors.bgSurface,
      borderRadius: 20,
      paddingVertical: 14,
      paddingHorizontal: 8,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    summaryRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    summaryCol: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 2,
      gap: 2,
    },
    summaryNum: {
      fontSize: 22,
      fontWeight: '800',
      color: colors.inkPrimary,
      letterSpacing: -0.5,
    },
    summaryLabel: {
      fontSize: 12,
      color: colors.inkMuted,
      fontWeight: '600',
    },
    summaryDivider: {
      width: 1,
      height: 28,
      backgroundColor: colors.borderHairline,
    },
    themeCard: {
      backgroundColor: colors.bgSurface,
      borderRadius: 18,
      padding: 8,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    themeBar: {
      backgroundColor: colors.bgCanvas,
      borderWidth: 0,
    },
    groupHeading: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkMuted,
      marginTop: 6,
      marginLeft: 4,
    },
    groupCard: {
      backgroundColor: colors.bgSurface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      overflow: 'hidden',
    },
    listRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 15,
      paddingVertical: 14,
    },
    reminderTapArea: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minWidth: 0,
    },
    rowDivider: {
      height: 1,
      backgroundColor: colors.borderHairline,
      marginLeft: 63,
    },
    rowIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    titleWithDot: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    rowTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    rowSub: {
      fontSize: 12,
      color: colors.inkMuted,
      lineHeight: 17,
    },
    statusPill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
    },
    statusPillText: {
      fontSize: 11,
      fontWeight: '700',
    },
    expandedForm: {
      paddingHorizontal: 15,
      paddingBottom: 16,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
      gap: 11,
    },
    label: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    keyInputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    input: {
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      borderRadius: 12,
      paddingHorizontal: 13,
      paddingVertical: 10,
      fontSize: 14,
      color: colors.inkPrimary,
    },
    eyeBtn: {
      padding: 10,
      borderRadius: 12,
      backgroundColor: colors.bgSubtle,
    },
    effortRow: {
      flexDirection: 'row',
      gap: 8,
    },
    effortChip: {
      flex: 1,
      paddingVertical: 9,
      borderRadius: 10,
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
    },
    effortChipActive: {
      backgroundColor: colors.brand,
      borderColor: colors.brand,
    },
    effortText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    effortTextActive: {
      color: colors.inkInverse,
    },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingTop: 2,
    },
    switchTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.inkPrimary,
    },
    advancedToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      alignSelf: 'flex-start',
      paddingVertical: 2,
    },
    advancedToggleText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    btnRow: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 2,
    },
    saveBtn: {
      flex: 1,
      backgroundColor: colors.brand,
      paddingVertical: 11,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    saveBtnText: {
      color: colors.inkInverse,
      fontSize: 14,
      fontWeight: '700',
    },
    testBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      backgroundColor: colors.brandSoft,
      paddingVertical: 11,
      borderRadius: 12,
    },
    testBtnText: {
      color: colors.brand,
      fontSize: 14,
      fontWeight: '700',
    },
    emptySnapRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 15,
    },
    snapRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 15,
      paddingVertical: 12,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
    },
    snapTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.inkPrimary,
    },
    snapTime: {
      fontSize: 11,
      color: colors.inkMuted,
    },
    undoBtn: {
      backgroundColor: colors.warningSoft,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
    },
    undoBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.warning,
    },
    undoneTag: {
      fontSize: 12,
      color: colors.inkMuted,
    },
    expandListBtn: {
      alignItems: 'center',
      paddingVertical: 11,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
    },
    expandListText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand,
    },
    versionFoot: {
      textAlign: 'center',
      fontSize: 12,
      color: colors.inkMuted,
      marginTop: 8,
    },
  });
