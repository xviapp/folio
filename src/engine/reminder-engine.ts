import { isAbortError } from '@/ai/deepseek-client';
import type { ReminderCheckResult } from '@/ai/schemas';
import type {
  LibraryRecord,
  ReminderEvalStatus,
  ReminderRuleRecord,
  ReminderRuntimeState,
} from '@/db/models';
import type { OmniRepository } from '@/db/repository';
import {
  formatLocalDate,
  formatLocalHHmm,
  formatWeekdayLabel,
  getIsoWeekday,
  getLocalWeekMonday,
  shiftLocalDate,
} from '@/engine/date';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type ReminderAiCheckRunner = (
  repo: OmniRepository,
  params: {
    title: string;
    checkPrompt: string;
    targetLibrarySlug?: string | null;
    nowDateStr?: string;
    nowTimeHHmm?: string;
    weekdayLabel?: string;
    signal?: AbortSignal;
  }
) => Promise<ReminderCheckResult>;

export interface EvaluateReminderOptions {
  now?: Date;
  force?: boolean;
  hasApiKeyOverride?: boolean;
  aiRunner?: ReminderAiCheckRunner;
  signal?: AbortSignal;
}

export interface EvaluatedReminderView {
  rule: ReminderRuleRecord;
  periodKey: string;
  status: ReminderEvalStatus;
  headline: string;
  message: string;
  streakCount: number;
  currentValue: number;
  isDismissed: boolean;
  isScheduledDayToday: boolean;
}

function formatCompactNumber(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return Number.isInteger(val) ? String(val) : val.toFixed(1).replace(/\.0$/, '');
}

export function isRuleScheduledOnDate(rule: ReminderRuleRecord, isoDate: string): boolean {
  if (rule.scheduleType === 'daily') return true;
  if (rule.weekdays.length === 0) return true;
  return rule.weekdays.includes(getIsoWeekday(isoDate));
}

export function getReminderPeriodKey(rule: ReminderRuleRecord, todayStr: string): string {
  if (rule.mode === 'local_habit' && rule.period === 'week') {
    return `week:${getLocalWeekMonday(todayStr)}`;
  }
  return todayStr;
}

function collectDailyMetricTotals(
  repo: OmniRepository,
  rule: ReminderRuleRecord,
  lib: LibraryRecord | null
): Map<string, number> {
  const byDate = new Map<string, number>();

  if (lib) {
    const resolvedDateKey =
      (rule.dateFieldKey && lib.fields.some((f) => f.key === rule.dateFieldKey)
        ? rule.dateFieldKey
        : null) ??
      lib.fields.find((f) => f.type === 'date')?.key ??
      null;

    const entries = repo.listHydratedEntries(lib.slug);
    for (const entry of entries) {
      const rawDate = resolvedDateKey ? String(entry.rawData[resolvedDateKey] ?? '').trim() : '';
      const dateStr = ISO_DATE_RE.test(rawDate) ? rawDate : formatLocalDate(entry.createdAt);

      let delta = 1;
      if (rule.metricType === 'sum' && rule.metricFieldKey) {
        const num = Number(entry.rawData[rule.metricFieldKey]);
        delta = Number.isFinite(num) && num > 0 ? num : 0;
      }
      if (delta > 0) {
        byDate.set(dateStr, (byDate.get(dateStr) ?? 0) + delta);
      }
    }
    return byDate;
  }

  // 通用日常规则：统计每日日常时间线动态条数
  const posts = repo.listTimelinePosts({ limit: 1500 });
  for (const post of posts) {
    byDate.set(post.occurredDate, (byDate.get(post.occurredDate) ?? 0) + 1);
  }
  return byDate;
}

function sumDateWindow(byDate: ReadonlyMap<string, number>, startIsoDate: string, days: number): number {
  let sum = 0;
  for (let i = 0; i < days; i++) {
    const d = i === 0 ? startIsoDate : shiftLocalDate(startIsoDate, i);
    sum += byDate.get(d) ?? 0;
  }
  return sum;
}

/**
 * 0ms 同步评估本地打卡规则（local_habit），自动统计当期完成值与连续达标天数/周数（Streak）
 */
export function evaluateLocalHabitRuleSync(
  repo: OmniRepository,
  rule: ReminderRuleRecord,
  now: Date = new Date()
): EvaluatedReminderView {
  const todayStr = formatLocalDate(now);
  const nowHHmm = formatLocalHHmm(now);
  const periodKey = getReminderPeriodKey(rule, todayStr);
  const isScheduledDayToday = isRuleScheduledOnDate(rule, todayStr);
  const isDismissed = rule.state.dismissedPeriodKey === periodKey;

  const lib = rule.librarySlug ? repo.getLibraryBySlug(rule.librarySlug) : null;
  if (!rule.isEnabled || (rule.libraryId && (!lib || !lib.isEnabled))) {
    return {
      rule,
      periodKey,
      status: 'pending',
      headline: rule.title,
      message: '',
      streakCount: 0,
      currentValue: 0,
      isDismissed,
      isScheduledDayToday,
    };
  }

  const byDate = collectDailyMetricTotals(repo, rule, lib);
  const unitLabel =
    lib && rule.metricType === 'sum' && rule.metricFieldKey
      ? lib.fields.find((f) => f.key === rule.metricFieldKey)?.unit || ''
      : '条';

  let currentValue = 0;
  let streakCount = 0;

  if (rule.period === 'week') {
    const thisMonday = getLocalWeekMonday(todayStr);
    currentValue = sumDateWindow(byDate, thisMonday, 7);
    const achievedThisWeek = currentValue >= rule.targetValue;
    let cursor = achievedThisWeek ? thisMonday : shiftLocalDate(thisMonday, -7);
    for (let guard = 0; guard < 520; guard++) {
      if (sumDateWindow(byDate, cursor, 7) >= rule.targetValue) {
        streakCount += 1;
        cursor = shiftLocalDate(cursor, -7);
      } else {
        break;
      }
    }
  } else {
    currentValue = byDate.get(todayStr) ?? 0;
    const achievedToday = currentValue >= rule.targetValue;
    let cursor = achievedToday ? todayStr : shiftLocalDate(todayStr, -1);
    for (let guard = 0; guard < 3660; guard++) {
      if ((byDate.get(cursor) ?? 0) >= rule.targetValue) {
        streakCount += 1;
        cursor = shiftLocalDate(cursor, -1);
      } else {
        break;
      }
    }
  }

  const periodWord = rule.period === 'week' ? '本周' : '今日';
  const streakUnit = rule.period === 'week' ? '周' : '天';

  if (currentValue >= rule.targetValue) {
    const streakPrefix = streakCount > 1 ? `已连续达标 ${streakCount} ${streakUnit} · ` : '';
    return {
      rule,
      periodKey,
      status: 'achieved',
      headline: `${rule.title} · 已达成`,
      message: `${streakPrefix}${periodWord}已完成 ${formatCompactNumber(currentValue)}${unitLabel}`,
      streakCount: Math.max(streakCount, 1),
      currentValue,
      isDismissed,
      isScheduledDayToday,
    };
  }

  if (isScheduledDayToday && nowHHmm >= rule.timeHHmm) {
    const baseRemind =
      rule.remindText.trim() ||
      (rule.period === 'week'
        ? `本周进度 ${formatCompactNumber(currentValue)}/${formatCompactNumber(rule.targetValue)}${unitLabel}，记得抽空完成哦`
        : `今天还没有完成「${rule.title}」，抽空记一笔吧`);
    const streakTail =
      streakCount > 0 && !rule.remindText.trim()
        ? `（已连续坚持 ${streakCount} ${streakUnit}）`
        : '';

    return {
      rule,
      periodKey,
      status: 'remind',
      headline: rule.title,
      message: `${baseRemind}${streakTail}`,
      streakCount,
      currentValue,
      isDismissed,
      isScheduledDayToday,
    };
  }

  return {
    rule,
    periodKey,
    status: 'pending',
    headline: rule.title,
    message: '',
    streakCount,
    currentValue,
    isDismissed,
    isScheduledDayToday,
  };
}

/**
 * 读取规则当前的同步快照视图（local_habit 实时重算，ai_prompt 读取当期已缓存状态或待评估态）
 */
export function getReminderCurrentViewSync(
  repo: OmniRepository,
  rule: ReminderRuleRecord,
  now: Date = new Date()
): EvaluatedReminderView {
  if (rule.mode === 'local_habit') {
    return evaluateLocalHabitRuleSync(repo, rule, now);
  }

  const todayStr = formatLocalDate(now);
  const periodKey = getReminderPeriodKey(rule, todayStr);
  const isScheduledDayToday = isRuleScheduledOnDate(rule, todayStr);
  const isDismissed = rule.state.dismissedPeriodKey === periodKey;

  const lib = rule.librarySlug ? repo.getLibraryBySlug(rule.librarySlug) : null;
  if (!rule.isEnabled || (rule.libraryId && (!lib || !lib.isEnabled))) {
    return {
      rule,
      periodKey,
      status: 'pending',
      headline: rule.title,
      message: '',
      streakCount: 0,
      currentValue: 0,
      isDismissed,
      isScheduledDayToday,
    };
  }

  if (rule.state.periodKey === periodKey && rule.state.status) {
    return {
      rule,
      periodKey,
      status: rule.state.status,
      headline: rule.state.headline || rule.title,
      message: rule.state.message || rule.remindText || '',
      streakCount: rule.state.streakCount ?? 0,
      currentValue: 0,
      isDismissed,
      isScheduledDayToday,
    };
  }

  return {
    rule,
    periodKey,
    status: 'pending',
    headline: rule.title,
    message: '',
    streakCount: 0,
    currentValue: 0,
    isDismissed,
    isScheduledDayToday,
  };
}

async function resolveHasApiKey(override?: boolean): Promise<boolean> {
  if (override !== undefined) return override;
  const { getDeepSeekApiKey } = await import('@/ai/settings-store');
  return Boolean(await getDeepSeekApiKey());
}

const activeAiRuleIds = new Set<string>();

/**
 * 评估单条 AI 提示词提醒规则（带时间窗门控、SQLite 游标缓存防重与断网/无 Key 降级）
 */
export async function evaluateAiPromptRule(
  repo: OmniRepository,
  ruleId: string,
  options?: EvaluateReminderOptions
): Promise<EvaluatedReminderView | null> {
  const rule = repo.getReminderRuleById(ruleId);
  if (!rule) return null;

  const now = options?.now ?? new Date();
  if (rule.mode !== 'ai_prompt') {
    const syncView = evaluateLocalHabitRuleSync(repo, rule, now);
    syncRuntimeStateIfChanged(repo, rule, {
      periodKey: syncView.periodKey,
      status: syncView.status,
      headline: syncView.headline,
      message: syncView.message,
      streakCount: syncView.streakCount,
      currentValue: syncView.currentValue,
      isOfflineFallback: false,
    });
    return syncView;
  }

  const todayStr = formatLocalDate(now);
  const nowHHmm = formatLocalHHmm(now);
  const periodKey = getReminderPeriodKey(rule, todayStr);
  const isScheduledDayToday = isRuleScheduledOnDate(rule, todayStr);
  const lib = rule.librarySlug ? repo.getLibraryBySlug(rule.librarySlug) : null;

  if (!options?.force) {
    if (!rule.isEnabled || (rule.libraryId && (!lib || !lib.isEnabled))) {
      return getReminderCurrentViewSync(repo, rule, now);
    }
    if (!isScheduledDayToday || nowHHmm < rule.timeHHmm) {
      if (rule.state.periodKey && rule.state.periodKey !== periodKey) {
        repo.patchReminderRuntimeState(
          rule.id,
          {
            periodKey,
            status: 'pending',
            headline: rule.title,
            message: '',
            isOfflineFallback: false,
          },
          { silent: true }
        );
      }
      const latest = repo.getReminderRuleById(rule.id) ?? rule;
      return getReminderCurrentViewSync(repo, latest, now);
    }
  }

  const currentCursor = repo.computeReminderDataCursor(rule.libraryId);
  if (
    !options?.force &&
    rule.state.periodKey === periodKey &&
    rule.state.evaluatedDataCursor === currentCursor &&
    !rule.state.isOfflineFallback &&
    rule.state.status &&
    rule.state.status !== 'pending'
  ) {
    return getReminderCurrentViewSync(repo, rule, now);
  }

  if (activeAiRuleIds.has(rule.id) && !options?.force) {
    return getReminderCurrentViewSync(repo, rule, now);
  }

  const hasApiKey = await resolveHasApiKey(options?.hasApiKeyOverride);
  if (!hasApiKey) {
    const fallbackPatch: Partial<ReminderRuntimeState> = {
      periodKey,
      evaluatedDataCursor: currentCursor,
      evaluatedAt: now.getTime(),
      isOfflineFallback: true,
      status: 'remind',
      headline: rule.title,
      message:
        rule.remindText.trim() ||
        '到时间检查今日计划啦（前往「设置」连接助手后可自动核对完成情况）',
    };
    const updated = repo.patchReminderRuntimeState(rule.id, fallbackPatch) ?? rule;
    return getReminderCurrentViewSync(repo, updated, now);
  }

  activeAiRuleIds.add(rule.id);
  try {
    const aiRunner: ReminderAiCheckRunner =
      options?.aiRunner ?? (await import('@/ai/agents')).runReminderCheckAgent;
    const verdict = await aiRunner(repo, {
      title: rule.title,
      checkPrompt: rule.checkPrompt,
      targetLibrarySlug: rule.librarySlug,
      nowDateStr: todayStr,
      nowTimeHHmm: nowHHmm,
      weekdayLabel: formatWeekdayLabel(getIsoWeekday(todayStr)),
      signal: options?.signal,
    });

    if (options?.signal?.aborted) {
      return getReminderCurrentViewSync(repo, rule, now);
    }

    // 记录发起本次评估时的数据游标；若请求在途期间刚好写入了新数据，下次检查游标不一致即可自动触发增量重评
    const patch: Partial<ReminderRuntimeState> = {
      periodKey,
      evaluatedDataCursor: currentCursor,
      evaluatedAt: Date.now(),
      isOfflineFallback: false,
      status: verdict.status,
      headline: verdict.headline.trim() || rule.title,
      message: verdict.message.trim(),
    };
    const updated = repo.patchReminderRuntimeState(rule.id, patch) ?? rule;
    return getReminderCurrentViewSync(repo, updated, now);
  } catch (err) {
    if (isAbortError(err)) {
      return getReminderCurrentViewSync(repo, rule, now);
    }
    const fallbackPatch: Partial<ReminderRuntimeState> = {
      periodKey,
      evaluatedDataCursor: currentCursor,
      evaluatedAt: Date.now(),
      isOfflineFallback: true,
      status: 'remind',
      headline: rule.title,
      message: rule.remindText.trim() || '到时间回顾今日计划啦',
    };
    const updated = repo.patchReminderRuntimeState(rule.id, fallbackPatch) ?? rule;
    return getReminderCurrentViewSync(repo, updated, now);
  } finally {
    activeAiRuleIds.delete(rule.id);
  }
}

function syncRuntimeStateIfChanged(
  repo: OmniRepository,
  rule: ReminderRuleRecord,
  next: Pick<
    ReminderRuntimeState,
    | 'periodKey'
    | 'status'
    | 'headline'
    | 'message'
    | 'streakCount'
    | 'currentValue'
    | 'isOfflineFallback'
  >
): void {
  const prev = rule.state;
  if (
    prev.periodKey === next.periodKey &&
    prev.status === next.status &&
    prev.headline === next.headline &&
    prev.message === next.message &&
    prev.streakCount === next.streakCount &&
    prev.currentValue === next.currentValue &&
    Boolean(prev.isOfflineFallback) === Boolean(next.isOfflineFallback)
  ) {
    return;
  }
  repo.patchReminderRuntimeState(rule.id, next, { silent: true });
}

/**
 * 同步刷新所有启用规则：
 * 1. 立即同步更新所有 local_habit 规则的 state_json；
 * 2. 异步评估已到时间窗且游标失效的 ai_prompt 规则。
 */
export async function refreshAllReminderEvaluations(
  repo: OmniRepository,
  options?: EvaluateReminderOptions
): Promise<EvaluatedReminderView[]> {
  const now = options?.now ?? new Date();
  const enabledRules = repo.listReminderRules({ enabledOnly: true });

  for (const r of enabledRules) {
    if (r.mode === 'local_habit') {
      const view = evaluateLocalHabitRuleSync(repo, r, now);
      syncRuntimeStateIfChanged(repo, r, {
        periodKey: view.periodKey,
        status: view.status,
        headline: view.headline,
        message: view.message,
        streakCount: view.streakCount,
        currentValue: view.currentValue,
        isOfflineFallback: false,
      });
    }
  }

  const aiRules = enabledRules.filter((r) => r.mode === 'ai_prompt');
  for (const r of aiRules) {
    if (options?.signal?.aborted) break;
    await evaluateAiPromptRule(repo, r.id, options);
  }

  return repo
    .listReminderRules({ enabledOnly: true })
    .map((r) => getReminderCurrentViewSync(repo, r, now));
}

/**
 * 将指定规则在当前周期标记为已跳过/已收起（免打扰）
 */
export function dismissReminderForCurrentPeriod(
  repo: OmniRepository,
  ruleId: string,
  now: Date = new Date()
): ReminderRuleRecord | null {
  const rule = repo.getReminderRuleById(ruleId);
  if (!rule) return null;
  const periodKey = getReminderPeriodKey(rule, formatLocalDate(now));
  return repo.patchReminderRuntimeState(ruleId, { dismissedPeriodKey: periodKey });
}
