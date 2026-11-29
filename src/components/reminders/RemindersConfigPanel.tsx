import Feather from '@expo/vector-icons/Feather';
import React, { useMemo, useState } from 'react';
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
import { runReminderCheckAgent } from '@/ai/agents';
import type { ReminderCheckResult } from '@/ai/schemas';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useRepository } from '@/context/omni-context';
import { useReminders } from '@/context/reminder-context';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { LibraryRecord, ReminderRuleRecord } from '@/db/models';
import { formatWeekdayLabel, normalizeTimeHHmm } from '@/engine/date';
import type {
  ReminderMetricType,
  ReminderMode,
  ReminderPeriod,
  ReminderScheduleType,
} from '@/schema/view-dsl';

const TIME_PRESETS = ['08:30', '12:30', '20:00', '21:30'] as const;
const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const SHORT_WEEKDAY_LABELS: Record<number, string> = {
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '日',
};

export interface RemindersConfigPanelProps {
  /** 在分类编辑器横向分页中使用时传入页面宽度 */
  width?: number;
  /** 限定在某主分类（及其附属子分类）内配置；不传则允许选择日常通用或任意启用分类 */
  fixedLibrary?: LibraryRecord | null;
  childLibraries?: readonly LibraryRecord[];
  /** 是否默认展开新建表单 */
  defaultCreateOpen?: boolean;
  /** 指定初始展开编辑的规则 ID */
  initialEditRuleId?: string | null;
}

interface RuleFormState {
  editingId: string | null;
  librarySlug: string;
  title: string;
  scheduleType: ReminderScheduleType;
  weekdays: number[];
  timeHHmm: string;
  mode: ReminderMode;
  period: ReminderPeriod;
  metricType: ReminderMetricType;
  metricFieldKey: string;
  targetValueText: string;
  checkPrompt: string;
  remindText: string;
}

export function formatReminderScheduleSummary(rule: ReminderRuleRecord): string {
  if (rule.scheduleType === 'daily') {
    return `每天 ${rule.timeHHmm}`;
  }
  const days =
    rule.weekdays.length === 5 &&
    rule.weekdays.every((d, idx) => d === idx + 1)
      ? '工作日'
      : rule.weekdays.map((d) => formatWeekdayLabel(d)).join(' / ');
  return `${days || '每周'} ${rule.timeHHmm}`;
}

function buildDefaultFormState(defaultSlug: string, lib?: LibraryRecord | null): RuleFormState {
  return {
    editingId: null,
    librarySlug: defaultSlug,
    title: lib ? `每日${lib.name}` : '每日计划检查',
    scheduleType: 'daily',
    weekdays: [1, 2, 3, 4, 5],
    timeHHmm: '21:00',
    mode: lib ? 'local_habit' : 'ai_prompt',
    period: 'day',
    metricType: 'count',
    metricFieldKey: '',
    targetValueText: '1',
    checkPrompt: '',
    remindText: '',
  };
}

function buildFormFromRule(rule: ReminderRuleRecord): RuleFormState {
  return {
    editingId: rule.id,
    librarySlug: rule.librarySlug ?? '',
    title: rule.title,
    scheduleType: rule.scheduleType,
    weekdays: rule.weekdays.length > 0 ? [...rule.weekdays] : [1, 2, 3, 4, 5],
    timeHHmm: rule.timeHHmm,
    mode: rule.mode,
    period: rule.period,
    metricType: rule.metricType,
    metricFieldKey: rule.metricFieldKey ?? '',
    targetValueText: String(rule.targetValue),
    checkPrompt: rule.checkPrompt,
    remindText: rule.remindText,
  };
}

export function RemindersConfigPanel({
  width,
  fixedLibrary,
  childLibraries = [],
  defaultCreateOpen = false,
  initialEditRuleId = null,
}: RemindersConfigPanelProps) {
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { repo, libraries, hasApiKey } = useRepository();
  const {
    rules,
    evaluatedViews,
    evaluatingRuleIds,
    notificationPermission,
    requestNotificationPermission,
    upsertRule,
    toggleRuleEnabled,
    deleteRule,
    runRuleCheckNow,
  } = useReminders();

  const scopeSlugs = useMemo(() => {
    if (!fixedLibrary) return null;
    return [fixedLibrary.slug, ...childLibraries.map((c) => c.slug)];
  }, [fixedLibrary, childLibraries]);

  const scopedRules = useMemo(() => {
    if (!scopeSlugs) return rules;
    const set = new Set(scopeSlugs);
    return rules.filter((r) => r.librarySlug !== null && set.has(r.librarySlug));
  }, [rules, scopeSlugs]);

  const selectableLibraries = useMemo(() => {
    if (fixedLibrary) {
      return [fixedLibrary, ...childLibraries];
    }
    return libraries.filter((l) => l.isEnabled);
  }, [fixedLibrary, childLibraries, libraries]);

  const defaultSlug = fixedLibrary ? fixedLibrary.slug : '';

  const [formOpen, setFormOpen] = useState<boolean>(() =>
    Boolean(defaultCreateOpen || initialEditRuleId)
  );
  const [form, setForm] = useState<RuleFormState>(() => {
    if (initialEditRuleId) {
      const target = rules.find((r) => r.id === initialEditRuleId);
      if (target) return buildFormFromRule(target);
    }
    return buildDefaultFormState(defaultSlug, fixedLibrary);
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dryRunning, setDryRunning] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<ReminderCheckResult | null>(null);

  const selectedFormLib = useMemo(
    () =>
      form.librarySlug
        ? selectableLibraries.find((l) => l.slug === form.librarySlug) ?? null
        : null,
    [form.librarySlug, selectableLibraries]
  );

  const numericFields = useMemo(
    () =>
      (selectedFormLib?.fields ?? []).filter(
        (f) => f.type === 'number' || f.type === 'currency'
      ),
    [selectedFormLib]
  );

  const evaluatedByRuleId = useMemo(
    () => new Map(evaluatedViews.map((v) => [v.rule.id, v])),
    [evaluatedViews]
  );

  const promptExamples = useMemo(() => {
    if (selectedFormLib) {
      return [
        `今天如果还没有记录「${selectedFormLib.name}」，温和提醒我并结合最近记录鼓励一句`,
        `检查最近 3 天的「${selectedFormLib.name}」打卡节奏，中断超过 2 天时提醒我恢复习惯`,
      ];
    }
    return [
      '今天没有学习英语或编程的话提醒我，顺便结合最近进度鼓励一句',
      '工作日晚上如果今天还没有运动记录，温和提醒我活动 15 分钟',
    ];
  }, [selectedFormLib]);

  const patchForm = (patch: Partial<RuleFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    if (formError) setFormError(null);
  };

  const openCreateForm = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setForm(buildDefaultFormState(defaultSlug, fixedLibrary));
    setFormError(null);
    setDryRunResult(null);
    setFormOpen(true);
  };

  const openEditForm = (rule: ReminderRuleRecord) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setForm(buildFormFromRule(rule));
    setFormError(null);
    setDryRunResult(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setFormOpen(false);
    setFormError(null);
    setDryRunResult(null);
  };

  const toggleWeekday = (day: number) => {
    setForm((prev) => {
      const exists = prev.weekdays.includes(day);
      const next = exists
        ? prev.weekdays.filter((d) => d !== day)
        : [...prev.weekdays, day].sort((a, b) => a - b);
      return { ...prev, weekdays: next.length > 0 ? next : [day] };
    });
  };

  const handleDryRunAi = async () => {
    if (!repo) return;
    if (!hasApiKey) {
      setFormError('试跑 AI 检查需要先在「设置」填写 DeepSeek API Key');
      return;
    }
    const cleanPrompt = form.checkPrompt.trim();
    if (!cleanPrompt) {
      setFormError('请先输入 AI 检查与提醒条件');
      return;
    }

    try {
      setDryRunning(true);
      setFormError(null);
      setDryRunResult(null);
      const res = await runReminderCheckAgent(repo, {
        title: form.title.trim() || '定期检查',
        checkPrompt: cleanPrompt,
        targetLibrarySlug: form.librarySlug || null,
      });
      setDryRunResult(res);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setDryRunning(false);
    }
  };

  const handleSaveRule = async () => {
    const cleanTitle = form.title.trim();
    if (!cleanTitle) {
      setFormError('请填写提醒名称');
      return;
    }
    if (!/^\d{1,2}:\d{2}$/.test(form.timeHHmm.trim())) {
      setFormError('时间格式请填 HH:mm（例如 21:00）');
      return;
    }
    const normalizedTime = normalizeTimeHHmm(form.timeHHmm.trim(), '');
    if (!normalizedTime) {
      setFormError('请填写有效的 24 小时制时间（00:00 ~ 23:59）');
      return;
    }

    const effectiveMetricType: ReminderMetricType =
      selectedFormLib && form.metricType === 'sum' && numericFields.length > 0
        ? 'sum'
        : 'count';
    const effectiveMetricField =
      effectiveMetricType === 'sum'
        ? form.metricFieldKey || numericFields[0]?.key || null
        : null;

    const targetNum = Number(form.targetValueText);
    if (form.mode === 'local_habit' && (!Number.isFinite(targetNum) || targetNum <= 0)) {
      setFormError('目标数值必须大于 0');
      return;
    }
    if (form.mode === 'ai_prompt' && !form.checkPrompt.trim()) {
      setFormError('请填写 AI 检查条件 Prompt');
      return;
    }

    try {
      setSaving(true);
      setFormError(null);
      await upsertRule({
        id: form.editingId ?? undefined,
        librarySlug: form.librarySlug || null,
        title: cleanTitle,
        isEnabled: true,
        scheduleType: form.scheduleType,
        weekdays: form.scheduleType === 'weekly' ? form.weekdays : [],
        timeHHmm: normalizedTime,
        mode: form.mode,
        period: form.period,
        metricType: effectiveMetricType,
        metricFieldKey: effectiveMetricField,
        targetValue: form.mode === 'local_habit' ? targetNum : 1,
        checkPrompt: form.mode === 'ai_prompt' ? form.checkPrompt.trim() : '',
        remindText: form.remindText.trim(),
      });
      closeForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
      style={width ? { width } : styles.flexOne}
      contentContainerStyle={styles.scrollContent}
    >
      {/* 通知权限状态提示 */}
      {notificationPermission === 'undetermined' ? (
        <Pressable
          onPress={() => void requestNotificationPermission()}
          style={({ pressed }) => [styles.permBanner, pressed && { opacity: 0.8 }]}
        >
          <Feather name="bell" size={14} color={colors.brand} />
          <Text style={styles.permBannerText}>
            点此开启手机系统通知权限，到点可在锁屏准时提醒 →
          </Text>
        </Pressable>
      ) : notificationPermission === 'denied' ? (
        <View style={[styles.permBanner, styles.permBannerWarn]}>
          <Feather name="bell-off" size={14} color={colors.warning} />
          <Text style={[styles.permBannerText, { color: colors.warning }]}>
            系统通知权限未开启，提醒将在打开 App 时以顶部轻卡片展示
          </Text>
        </View>
      ) : null}

      {/* 顶部栏 */}
      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle}>
          定期提醒与激励 · {scopedRules.length} 条
        </Text>
        {!formOpen ? (
          <Pressable
            onPress={openCreateForm}
            style={({ pressed }) => [styles.addBtn, pressed && { opacity: 0.78 }]}
          >
            <Feather name="plus" size={14} color={colors.brand} />
            <Text style={styles.addBtnText}>新建提醒</Text>
          </Pressable>
        ) : null}
      </View>

      {/* 内联新建/编辑表单（避免嵌套 Modal 冲突） */}
      {formOpen ? (
        <View style={styles.formCard}>
          <View style={styles.formHeaderRow}>
            <Text style={styles.formTitle}>
              {form.editingId ? '编辑提醒规则' : '新建提醒规则'}
            </Text>
            <Pressable hitSlop={8} onPress={closeForm}>
              <Feather name="x" size={17} color={colors.inkMuted} />
            </Pressable>
          </View>

          {/* 归属对象选择（非单一固定表时展示） */}
          {!fixedLibrary || childLibraries.length > 0 ? (
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>关联目标</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.chipsRow}>
                  {!fixedLibrary ? (
                    <Pressable
                      onPress={() =>
                        patchForm({
                          librarySlug: '',
                          metricType: 'count',
                          metricFieldKey: '',
                        })
                      }
                      style={[
                        styles.choiceChip,
                        !form.librarySlug && styles.choiceChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.choiceChipText,
                          !form.librarySlug && styles.choiceChipTextActive,
                        ]}
                      >
                        ✨ 日常通用日程
                      </Text>
                    </Pressable>
                  ) : null}
                  {selectableLibraries.map((lib) => {
                    const active = form.librarySlug === lib.slug;
                    return (
                      <Pressable
                        key={lib.slug}
                        onPress={() =>
                          patchForm({
                            librarySlug: lib.slug,
                            metricFieldKey: '',
                          })
                        }
                        style={[styles.choiceChip, active && styles.choiceChipActive]}
                      >
                        <Text
                          style={[
                            styles.choiceChipText,
                            active && styles.choiceChipTextActive,
                          ]}
                        >
                          {lib.icon} {lib.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            </View>
          ) : null}

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>提醒名称</Text>
            <TextInput
              value={form.title}
              onChangeText={(title) => patchForm({ title })}
              placeholder="如：睡前阅读打卡、今日 Rust 学习检查"
              placeholderTextColor={colors.inkMuted}
              maxLength={60}
              style={styles.input}
            />
          </View>

          {/* 触发频率与时间 */}
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>提醒频率与时间</Text>
            <View style={styles.chipsRow}>
              <Pressable
                onPress={() => patchForm({ scheduleType: 'daily' })}
                style={[
                  styles.choiceChip,
                  form.scheduleType === 'daily' && styles.choiceChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.choiceChipText,
                    form.scheduleType === 'daily' && styles.choiceChipTextActive,
                  ]}
                >
                  每天
                </Text>
              </Pressable>
              <Pressable
                onPress={() => patchForm({ scheduleType: 'weekly' })}
                style={[
                  styles.choiceChip,
                  form.scheduleType === 'weekly' && styles.choiceChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.choiceChipText,
                    form.scheduleType === 'weekly' && styles.choiceChipTextActive,
                  ]}
                >
                  每周指定日
                </Text>
              </Pressable>
            </View>

            {form.scheduleType === 'weekly' ? (
              <View style={styles.weekdaysRow}>
                {ALL_WEEKDAYS.map((day) => {
                  const active = form.weekdays.includes(day);
                  return (
                    <Pressable
                      key={day}
                      onPress={() => toggleWeekday(day)}
                      style={[styles.dayCircle, active && styles.dayCircleActive]}
                    >
                      <Text
                        style={[styles.dayCircleText, active && styles.dayCircleTextActive]}
                      >
                        {SHORT_WEEKDAY_LABELS[day]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <View style={styles.timeRow}>
              <TextInput
                value={form.timeHHmm}
                onChangeText={(timeHHmm) => patchForm({ timeHHmm })}
                placeholder="21:00"
                placeholderTextColor={colors.inkMuted}
                maxLength={5}
                keyboardType="numbers-and-punctuation"
                style={[styles.input, styles.timeInput]}
              />
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.chipsRow}>
                  {TIME_PRESETS.map((preset) => {
                    const active = form.timeHHmm.trim() === preset;
                    return (
                      <Pressable
                        key={preset}
                        onPress={() => patchForm({ timeHHmm: preset })}
                        style={[styles.presetChip, active && styles.presetChipActive]}
                      >
                        <Text
                          style={[
                            styles.presetChipText,
                            active && styles.presetChipTextActive,
                          ]}
                        >
                          {preset}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            </View>
          </View>

          {/* 模式切换：快捷打卡 vs AI 智能检查 */}
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>判断方式</Text>
            <View style={styles.modeSwitchRow}>
              <Pressable
                onPress={() => patchForm({ mode: 'local_habit' })}
                style={[
                  styles.modeCard,
                  form.mode === 'local_habit' && styles.modeCardActive,
                ]}
              >
                <Feather
                  name="check-circle"
                  size={14}
                  color={form.mode === 'local_habit' ? colors.brand : colors.inkMuted}
                />
                <View style={{ flex: 1, gap: 1 }}>
                  <Text
                    style={[
                      styles.modeCardTitle,
                      form.mode === 'local_habit' && { color: colors.brand },
                    ]}
                  >
                    快捷打卡
                  </Text>
                  <Text style={styles.modeCardDesc}>本地统计条数/时长，自动算连续天数</Text>
                </View>
              </Pressable>

              <Pressable
                onPress={() => patchForm({ mode: 'ai_prompt' })}
                style={[
                  styles.modeCard,
                  form.mode === 'ai_prompt' && styles.modeCardActive,
                ]}
              >
                <Feather
                  name="cpu"
                  size={14}
                  color={form.mode === 'ai_prompt' ? colors.brand : colors.inkMuted}
                />
                <View style={{ flex: 1, gap: 1 }}>
                  <Text
                    style={[
                      styles.modeCardTitle,
                      form.mode === 'ai_prompt' && { color: colors.brand },
                    ]}
                  >
                    AI 分析提醒
                  </Text>
                  <Text style={styles.modeCardDesc}>按 Prompt 检查今日记录并定制鼓励</Text>
                </View>
              </Pressable>
            </View>
          </View>

          {form.mode === 'local_habit' ? (
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>打卡达标条件</Text>
              <View style={styles.chipsRow}>
                <Pressable
                  onPress={() => patchForm({ period: 'day' })}
                  style={[
                    styles.choiceChip,
                    form.period === 'day' && styles.choiceChipActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.choiceChipText,
                      form.period === 'day' && styles.choiceChipTextActive,
                    ]}
                  >
                    当日达标
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => patchForm({ period: 'week' })}
                  style={[
                    styles.choiceChip,
                    form.period === 'week' && styles.choiceChipActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.choiceChipText,
                      form.period === 'week' && styles.choiceChipTextActive,
                    ]}
                  >
                    本周累计达标
                  </Text>
                </Pressable>
              </View>

              {numericFields.length > 0 ? (
                <View style={styles.chipsRow}>
                  <Pressable
                    onPress={() => patchForm({ metricType: 'count', metricFieldKey: '' })}
                    style={[
                      styles.choiceChip,
                      form.metricType === 'count' && styles.choiceChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.choiceChipText,
                        form.metricType === 'count' && styles.choiceChipTextActive,
                      ]}
                    >
                      按记录条数
                    </Text>
                  </Pressable>
                  {numericFields.map((nf) => {
                    const active =
                      form.metricType === 'sum' &&
                      (form.metricFieldKey === nf.key ||
                        (!form.metricFieldKey && numericFields[0]?.key === nf.key));
                    return (
                      <Pressable
                        key={nf.key}
                        onPress={() =>
                          patchForm({ metricType: 'sum', metricFieldKey: nf.key })
                        }
                        style={[styles.choiceChip, active && styles.choiceChipActive]}
                      >
                        <Text
                          style={[
                            styles.choiceChipText,
                            active && styles.choiceChipTextActive,
                          ]}
                        >
                          累加「{nf.label}」
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              <View style={styles.targetRow}>
                <Text style={styles.subLabel}>目标阈值 ≥</Text>
                <TextInput
                  value={form.targetValueText}
                  onChangeText={(targetValueText) => patchForm({ targetValueText })}
                  keyboardType="decimal-pad"
                  placeholder="1"
                  placeholderTextColor={colors.inkMuted}
                  style={[styles.input, styles.targetInput]}
                />
                <Text style={styles.subLabel}>
                  {form.metricType === 'sum' && numericFields.length > 0
                    ? (numericFields.find((f) => f.key === form.metricFieldKey)?.unit ??
                      numericFields[0]?.unit ??
                      '')
                    : '条'}
                </Text>
              </View>

              <TextInput
                value={form.remindText}
                onChangeText={(remindText) => patchForm({ remindText })}
                placeholder="自定义未打卡提醒语（可选，留空使用温和默认文案）"
                placeholderTextColor={colors.inkMuted}
                maxLength={120}
                style={styles.input}
              />
            </View>
          ) : (
            <View style={styles.fieldGroup}>
              <View style={styles.promptLabelRow}>
                <Text style={styles.label}>AI 检查与激励条件（Prompt）</Text>
                <Pressable
                  disabled={dryRunning}
                  onPress={() => void handleDryRunAi()}
                  style={({ pressed }) => [
                    styles.dryRunBtn,
                    dryRunning && { opacity: 0.5 },
                    pressed && { opacity: 0.78 },
                  ]}
                >
                  {dryRunning ? (
                    <ActivityIndicator size="small" color={colors.brand} />
                  ) : (
                    <Feather name="play" size={11} color={colors.brand} />
                  )}
                  <Text style={styles.dryRunBtnText}>试跑一下</Text>
                </Pressable>
              </View>

              <TextInput
                value={form.checkPrompt}
                onChangeText={(checkPrompt) => patchForm({ checkPrompt })}
                multiline
                textAlignVertical="top"
                maxLength={400}
                placeholder="例如：今天没有学习 Rust 的话提醒我，如果有学过就结合最近进度鼓励一句..."
                placeholderTextColor={colors.inkMuted}
                style={styles.promptArea}
              />

              <View style={styles.exampleList}>
                {promptExamples.map((ex, idx) => (
                  <Pressable
                    key={idx}
                    onPress={() => patchForm({ checkPrompt: ex })}
                    style={({ pressed }) => [
                      styles.examplePill,
                      pressed && { opacity: 0.75 },
                    ]}
                  >
                    <Text style={styles.examplePillText} numberOfLines={1}>
                      示例：{ex}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {dryRunResult ? (
                <View style={styles.dryRunBox}>
                  <Text style={styles.dryRunBadge}>
                    试跑判定：
                    {dryRunResult.status === 'remind'
                      ? '🔔 触发提醒'
                      : dryRunResult.status === 'achieved'
                        ? '🔥 已达成激励'
                        : '⏭ 当期静默跳过'}
                  </Text>
                  <Text style={styles.dryRunHeadline}>{dryRunResult.headline}</Text>
                  <Text style={styles.dryRunMsg}>{dryRunResult.message}</Text>
                </View>
              ) : null}

              <TextInput
                value={form.remindText}
                onChangeText={(remindText) => patchForm({ remindText })}
                placeholder="锁屏系统通知短句（可选，如：到时间检查今日学习计划啦）"
                placeholderTextColor={colors.inkMuted}
                maxLength={120}
                style={styles.input}
              />
            </View>
          )}

          {formError ? (
            <View style={styles.errorBox}>
              <Feather name="alert-circle" size={13} color={colors.danger} />
              <Text style={styles.errorText}>{formError}</Text>
            </View>
          ) : null}

          <View style={styles.formActionsRow}>
            <Pressable onPress={closeForm} style={styles.cancelBtn}>
              <Text style={styles.cancelBtnText}>取消</Text>
            </Pressable>
            <Pressable
              disabled={saving}
              onPress={() => void handleSaveRule()}
              style={[styles.saveBtn, saving && { opacity: 0.6 }]}
            >
              <Text style={styles.saveBtnText}>
                {form.editingId ? '保存修改' : '添加提醒'}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* 已配置的提醒规则列表 */}
      {scopedRules.length === 0 && !formOpen ? (
        <View style={styles.emptyBox}>
          <View style={styles.emptyIconCircle}>
            <Feather name="bell" size={18} color={colors.brand} />
          </View>
          <Text style={styles.emptyTitle}>暂未配置定期提醒</Text>
          <Text style={styles.emptyDesc}>
            支持零 Token 习惯打卡（自动统计连续天数）或按自定义 Prompt 调用 AI 检查今日记录
          </Text>
          <Pressable
            onPress={openCreateForm}
            style={({ pressed }) => [styles.emptyCtaBtn, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.emptyCtaText}>+ 新建第一条提醒</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.rulesList}>
          {scopedRules.map((rule) => {
            const view = evaluatedByRuleId.get(rule.id);
            const isEvaluating = evaluatingRuleIds.has(rule.id);
            const libTone = rule.libraryColor
              ? (tones[rule.libraryColor] ?? tones.teal)
              : tones.teal;

            return (
              <View key={rule.id} style={styles.ruleCard}>
                <View style={styles.ruleTopRow}>
                  <View style={styles.ruleTitleWrap}>
                    <View style={styles.ruleBadgesRow}>
                      {!fixedLibrary ? (
                        <View
                          style={[
                            styles.libTag,
                            {
                              backgroundColor: rule.librarySlug
                                ? libTone.soft
                                : colors.brandSoft,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.libTagText,
                              {
                                color: rule.librarySlug ? libTone.ink : colors.brand,
                              },
                            ]}
                          >
                            {rule.librarySlug
                              ? `${rule.libraryIcon ?? ''} ${rule.libraryName}`
                              : '✨ 日常日程'}
                          </Text>
                        </View>
                      ) : null}
                      <View style={styles.modeTag}>
                        <Text style={styles.modeTagText}>
                          {rule.mode === 'ai_prompt' ? 'AI 分析' : '快捷打卡'}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[styles.ruleTitle, !rule.isEnabled && styles.ruleTitleMuted]}
                      numberOfLines={1}
                    >
                      {rule.title}
                    </Text>
                    <Text style={styles.ruleMeta} numberOfLines={2}>
                      {formatReminderScheduleSummary(rule)}
                      {rule.mode === 'local_habit'
                        ? ` · ${rule.period === 'week' ? '每周' : '每日'} ≥ ${rule.targetValue}${rule.metricType === 'sum' ? '' : '条'}`
                        : rule.checkPrompt
                          ? ` · ${rule.checkPrompt}`
                          : ''}
                    </Text>
                  </View>

                  <Switch
                    value={rule.isEnabled}
                    onValueChange={(next) => void toggleRuleEnabled(rule.id, next)}
                    trackColor={{ false: colors.borderStrong, true: colors.brand }}
                  />
                </View>

                {rule.isEnabled && view && view.status !== 'pending' ? (
                  <View
                    style={[
                      styles.liveStatusStrip,
                      view.status === 'achieved'
                        ? styles.liveStatusAchieved
                        : view.status === 'remind'
                          ? styles.liveStatusRemind
                          : styles.liveStatusSkip,
                    ]}
                  >
                    <Text
                      style={[
                        styles.liveStatusText,
                        view.status === 'achieved'
                          ? { color: colors.success }
                          : view.status === 'remind'
                            ? { color: colors.warning }
                            : { color: colors.inkSecondary },
                      ]}
                      numberOfLines={2}
                    >
                      {view.status === 'achieved'
                        ? `🔥 ${view.message || view.headline}`
                        : view.status === 'remind'
                          ? `🔔 ${view.message || view.headline}`
                          : `已跳过当期：${view.message || '无需提醒'}`}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.ruleFooterRow}>
                  {rule.mode === 'ai_prompt' && rule.isEnabled ? (
                    <Pressable
                      disabled={isEvaluating}
                      onPress={() => void runRuleCheckNow(rule.id)}
                      style={({ pressed }) => [
                        styles.ruleActionBtn,
                        pressed && { opacity: 0.72 },
                      ]}
                    >
                      {isEvaluating ? (
                        <ActivityIndicator size="small" color={colors.brand} />
                      ) : (
                        <Feather name="refresh-cw" size={12} color={colors.brand} />
                      )}
                      <Text style={[styles.ruleActionText, { color: colors.brand }]}>
                        立即检查
                      </Text>
                    </Pressable>
                  ) : null}

                  <Pressable
                    onPress={() => openEditForm(rule)}
                    style={({ pressed }) => [
                      styles.ruleActionBtn,
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    <Feather name="edit-2" size={12} color={colors.inkSecondary} />
                    <Text style={styles.ruleActionText}>编辑</Text>
                  </Pressable>

                  <Pressable
                    onPress={() => void deleteRule(rule.id)}
                    style={({ pressed }) => [
                      styles.ruleActionBtn,
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    <Feather name="trash-2" size={12} color={colors.danger} />
                    <Text style={[styles.ruleActionText, { color: colors.danger }]}>
                      删除
                    </Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    flexOne: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 18,
      paddingVertical: 14,
      gap: 12,
    },
    permBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.brandSoft,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    permBannerWarn: {
      backgroundColor: colors.warningSoft,
    },
    permBannerText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      color: colors.brand,
      lineHeight: 17,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    sectionTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    addBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: colors.brandSoft,
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
    },
    addBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand,
    },
    formCard: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.brandBorder,
      gap: 12,
    },
    formHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    formTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    fieldGroup: {
      gap: 7,
    },
    label: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    subLabel: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    input: {
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      borderRadius: 11,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 14,
      color: colors.inkPrimary,
    },
    chipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 7,
    },
    choiceChip: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    choiceChipActive: {
      backgroundColor: colors.brand,
      borderColor: colors.brand,
    },
    choiceChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    choiceChipTextActive: {
      color: colors.inkInverse,
      fontWeight: '700',
    },
    weekdaysRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingTop: 2,
    },
    dayCircle: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dayCircleActive: {
      backgroundColor: colors.brand,
      borderColor: colors.brand,
    },
    dayCircleText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    dayCircleTextActive: {
      color: colors.inkInverse,
    },
    timeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    timeInput: {
      width: 84,
      textAlign: 'center',
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    presetChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 9,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    presetChipActive: {
      backgroundColor: colors.brandSoft,
      borderColor: colors.brand,
    },
    presetChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
      fontVariant: ['tabular-nums'],
    },
    presetChipTextActive: {
      color: colors.brand,
      fontWeight: '700',
    },
    modeSwitchRow: {
      flexDirection: 'row',
      gap: 8,
    },
    modeCard: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      padding: 10,
      borderRadius: 12,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    modeCardActive: {
      backgroundColor: colors.brandSoft,
      borderColor: colors.brand,
    },
    modeCardTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    modeCardDesc: {
      fontSize: 11,
      lineHeight: 15,
      color: colors.inkMuted,
    },
    targetRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    targetInput: {
      width: 82,
      textAlign: 'center',
      fontWeight: '700',
    },
    promptLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    dryRunBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: colors.brandSoft,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
    },
    dryRunBtnText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
    },
    promptArea: {
      minHeight: 78,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      borderRadius: 11,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 13,
      lineHeight: 19,
      color: colors.inkPrimary,
    },
    exampleList: {
      gap: 5,
    },
    examplePill: {
      backgroundColor: colors.bgSurface,
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    examplePillText: {
      fontSize: 11,
      color: colors.inkSecondary,
    },
    dryRunBox: {
      backgroundColor: colors.bgSurface,
      borderRadius: 11,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.brandBorder,
      gap: 3,
    },
    dryRunBadge: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
    },
    dryRunHeadline: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    dryRunMsg: {
      fontSize: 12,
      lineHeight: 18,
      color: colors.inkSecondary,
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.dangerSoft,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 9,
    },
    errorText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      color: colors.danger,
    },
    formActionsRow: {
      flexDirection: 'row',
      gap: 8,
      paddingTop: 2,
    },
    cancelBtn: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: 11,
      backgroundColor: colors.bgSubtle,
      alignItems: 'center',
    },
    cancelBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    saveBtn: {
      flex: 1.5,
      paddingVertical: 10,
      borderRadius: 11,
      backgroundColor: colors.brand,
      alignItems: 'center',
    },
    saveBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkInverse,
    },
    emptyBox: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 16,
      padding: 22,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      gap: 7,
    },
    emptyIconCircle: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.brandSoft,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 2,
    },
    emptyTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    emptyDesc: {
      fontSize: 12,
      lineHeight: 18,
      color: colors.inkMuted,
      textAlign: 'center',
    },
    emptyCtaBtn: {
      marginTop: 4,
      backgroundColor: colors.brand,
      paddingHorizontal: 15,
      paddingVertical: 8,
      borderRadius: 999,
    },
    emptyCtaText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkInverse,
    },
    rulesList: {
      gap: 9,
    },
    ruleCard: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 14,
      padding: 13,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 9,
    },
    ruleTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    ruleTitleWrap: {
      flex: 1,
      gap: 3,
      minWidth: 0,
    },
    ruleBadgesRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 5,
    },
    libTag: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
    },
    libTagText: {
      fontSize: 10,
      fontWeight: '700',
    },
    modeTag: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: colors.bgSubtle,
    },
    modeTagText: {
      fontSize: 10,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    ruleTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    ruleTitleMuted: {
      color: colors.inkMuted,
    },
    ruleMeta: {
      fontSize: 12,
      lineHeight: 17,
      color: colors.inkSecondary,
    },
    liveStatusStrip: {
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    liveStatusAchieved: {
      backgroundColor: colors.successSoft,
    },
    liveStatusRemind: {
      backgroundColor: colors.warningSoft,
    },
    liveStatusSkip: {
      backgroundColor: colors.bgSubtle,
    },
    liveStatusText: {
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 17,
    },
    ruleFooterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 12,
      paddingTop: 4,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
    },
    ruleActionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingVertical: 2,
    },
    ruleActionText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
  });
