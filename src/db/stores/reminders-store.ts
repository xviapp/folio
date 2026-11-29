import { normalizeTimeHHmm } from '@/engine/date';
import { createId } from '@/engine/id';
import type {
  ReminderMetricType,
  ReminderMode,
  ReminderPeriod,
  ReminderScheduleType,
} from '@/schema/view-dsl';
import type {
  ReminderRuleInput,
  ReminderRuleRecord,
  ReminderRuntimeState,
} from '../models';
import type { SyncSqlDriver } from '../types';
import type { LibrariesStore } from './libraries-store';

interface RawReminderRow {
  id: string;
  library_id: string | null;
  title: string;
  is_enabled: number;
  schedule_type: string;
  weekdays_json: string;
  time_hhmm: string;
  mode: string;
  period: string;
  metric_type: string;
  metric_field_key: string | null;
  date_field_key: string | null;
  target_value: number;
  check_prompt: string;
  remind_text: string;
  state_json: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export interface ListReminderRulesOptions {
  /** 仅返回指定分类集合的规则 */
  librarySlugs?: readonly string[];
  /** 仅返回不绑定分类的日常通用规则 */
  onlyGlobal?: boolean;
  /** 仅返回规则自身开启（且所属分类若存在也处于开启状态）的规则 */
  enabledOnly?: boolean;
}

function parseWeekdaysJson(raw: string): number[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
      )
    ).sort((a, b) => a - b);
  } catch {
    return [];
  }
}

function parseStateJson(raw: string): ReminderRuntimeState {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as ReminderRuntimeState;
    }
    return {};
  } catch {
    return {};
  }
}

export class RemindersStore {
  constructor(
    private driver: SyncSqlDriver,
    private libraries: LibrariesStore
  ) {}

  private hydrateRow(row: RawReminderRow): ReminderRuleRecord | null {
    const { byId } = this.libraries.ensureCache();
    const lib = row.library_id ? byId.get(row.library_id) : undefined;
    if (row.library_id && !lib) {
      return null;
    }

    const scheduleType: ReminderScheduleType =
      row.schedule_type === 'weekly' ? 'weekly' : 'daily';
    const mode: ReminderMode = row.mode === 'ai_prompt' ? 'ai_prompt' : 'local_habit';
    const period: ReminderPeriod = row.period === 'week' ? 'week' : 'day';
    const metricType: ReminderMetricType =
      lib && row.metric_type === 'sum' ? 'sum' : 'count';

    return {
      id: row.id,
      libraryId: lib?.id ?? null,
      librarySlug: lib?.slug ?? null,
      libraryName: lib?.name ?? null,
      libraryIcon: lib?.icon ?? null,
      libraryColor: lib?.color ?? null,
      title: row.title,
      isEnabled: row.is_enabled !== 0,
      scheduleType,
      weekdays: parseWeekdaysJson(row.weekdays_json),
      timeHHmm: normalizeTimeHHmm(row.time_hhmm, '21:00'),
      mode,
      period,
      metricType,
      metricFieldKey: lib && metricType === 'sum' ? (row.metric_field_key || null) : null,
      dateFieldKey: lib ? (row.date_field_key || null) : null,
      targetValue: Number.isFinite(row.target_value) && row.target_value > 0 ? row.target_value : 1,
      checkPrompt: row.check_prompt ?? '',
      remindText: row.remind_text ?? '',
      state: parseStateJson(row.state_json),
      sortOrder: row.sort_order,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listReminderRules(options?: ListReminderRulesOptions): ReminderRuleRecord[] {
    const rows = this.driver.getAllSync<RawReminderRow>(
      'SELECT * FROM reminder_rules ORDER BY sort_order ASC, created_at ASC'
    );
    const { byId } = this.libraries.ensureCache();
    const slugFilter =
      options?.librarySlugs && options.librarySlugs.length > 0
        ? new Set(options.librarySlugs)
        : null;

    const out: ReminderRuleRecord[] = [];
    for (const r of rows) {
      const hydrated = this.hydrateRow(r);
      if (!hydrated) continue;

      if (options?.onlyGlobal && hydrated.libraryId !== null) {
        continue;
      }
      if (slugFilter) {
        if (!hydrated.librarySlug || !slugFilter.has(hydrated.librarySlug)) {
          continue;
        }
      }
      if (options?.enabledOnly) {
        if (!hydrated.isEnabled) continue;
        if (hydrated.libraryId) {
          const lib = byId.get(hydrated.libraryId);
          if (!lib || !lib.isEnabled) continue;
        }
      }
      out.push(hydrated);
    }
    return out;
  }

  getReminderRuleById(id: string): ReminderRuleRecord | null {
    const row = this.driver.getFirstSync<RawReminderRow>(
      'SELECT * FROM reminder_rules WHERE id = ?',
      [id]
    );
    return row ? this.hydrateRow(row) : null;
  }

  upsertReminderRuleInternal(
    input: ReminderRuleInput,
    options?: { sortOrder?: number }
  ): string {
    const cleanTitle = String(input.title ?? '').trim();
    if (!cleanTitle) {
      throw new Error('请填写提醒名称');
    }

    const targetSlug = input.librarySlug?.trim() || null;
    const lib = targetSlug ? this.libraries.getLibraryBySlug(targetSlug) : null;
    if (targetSlug && !lib) {
      throw new Error(`未找到关联分类: ${targetSlug}`);
    }
    const libraryId = lib ? lib.id : null;

    const scheduleType: ReminderScheduleType =
      input.scheduleType === 'weekly' ? 'weekly' : 'daily';
    const cleanWeekdays =
      scheduleType === 'weekly'
        ? (() => {
            const list = Array.from(
              new Set(
                (input.weekdays ?? [])
                  .map((n) => Number(n))
                  .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
              )
            ).sort((a, b) => a - b);
            return list.length > 0 ? list : [1, 2, 3, 4, 5];
          })()
        : [];
    const timeHHmm = normalizeTimeHHmm(input.timeHHmm ?? '21:00', '21:00');
    const mode: ReminderMode = input.mode === 'ai_prompt' ? 'ai_prompt' : 'local_habit';
    const checkPrompt = String(input.checkPrompt ?? '').trim();
    if (mode === 'ai_prompt' && !checkPrompt) {
      throw new Error('请填写 AI 检查条件与提醒要求');
    }

    const period: ReminderPeriod = input.period === 'week' ? 'week' : 'day';
    const metricType: ReminderMetricType =
      libraryId && input.metricType === 'sum' ? 'sum' : 'count';
    const metricFieldKey =
      libraryId && metricType === 'sum' ? (input.metricFieldKey?.trim() || null) : null;
    if (metricType === 'sum' && !metricFieldKey) {
      throw new Error('请选择需要累加的数值或金额字段');
    }
    const dateFieldKey = libraryId ? (input.dateFieldKey?.trim() || null) : null;
    const rawTarget = Number(input.targetValue ?? 1);
    const targetValue = Number.isFinite(rawTarget) && rawTarget > 0 ? rawTarget : 1;
    const remindText = String(input.remindText ?? '').trim();

    const now = Date.now();
    const existing = input.id
      ? this.driver.getFirstSync<RawReminderRow>('SELECT * FROM reminder_rules WHERE id = ?', [
          input.id,
        ])
      : null;

    const id = existing ? existing.id : input.id?.trim() || createId('rem');
    const isEnabled =
      input.isEnabled !== undefined
        ? input.isEnabled
          ? 1
          : 0
        : existing
          ? Number(existing.is_enabled)
          : 1;

    let sortOrder = options?.sortOrder ?? existing?.sort_order;
    if (sortOrder === undefined) {
      const maxRow = this.driver.getFirstSync<{ max_order: number | null }>(
        'SELECT MAX(sort_order) AS max_order FROM reminder_rules'
      );
      sortOrder = (maxRow?.max_order ?? -1) + 1;
    }

    if (existing) {
      const prevState = parseStateJson(existing.state_json);
      // 修改规则配置后清空当期评估缓存以便立即重算，但保留已排期的通知句柄以供调度器对比取消
      const nextState: ReminderRuntimeState = {
        ...(prevState.scheduledNotifications
          ? { scheduledNotifications: prevState.scheduledNotifications }
          : {}),
      };

      this.driver.runSync(
        `UPDATE reminder_rules
         SET library_id = ?, title = ?, is_enabled = ?, schedule_type = ?, weekdays_json = ?,
             time_hhmm = ?, mode = ?, period = ?, metric_type = ?, metric_field_key = ?,
             date_field_key = ?, target_value = ?, check_prompt = ?, remind_text = ?,
             state_json = ?, sort_order = ?, updated_at = ?
         WHERE id = ?`,
        [
          libraryId,
          cleanTitle,
          isEnabled,
          scheduleType,
          JSON.stringify(cleanWeekdays),
          timeHHmm,
          mode,
          period,
          metricType,
          metricFieldKey,
          dateFieldKey,
          targetValue,
          checkPrompt,
          remindText,
          JSON.stringify(nextState),
          sortOrder,
          now,
          id,
        ]
      );
    } else {
      this.driver.runSync(
        `INSERT INTO reminder_rules (
           id, library_id, title, is_enabled, schedule_type, weekdays_json, time_hhmm,
           mode, period, metric_type, metric_field_key, date_field_key, target_value,
           check_prompt, remind_text, state_json, sort_order, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`,
        [
          id,
          libraryId,
          cleanTitle,
          isEnabled,
          scheduleType,
          JSON.stringify(cleanWeekdays),
          timeHHmm,
          mode,
          period,
          metricType,
          metricFieldKey,
          dateFieldKey,
          targetValue,
          checkPrompt,
          remindText,
          sortOrder,
          now,
          now,
        ]
      );
    }

    return id;
  }

  setReminderRuleEnabledInternal(id: string, isEnabled: boolean): void {
    this.driver.runSync(
      'UPDATE reminder_rules SET is_enabled = ?, updated_at = ? WHERE id = ?',
      [isEnabled ? 1 : 0, Date.now(), id]
    );
  }

  patchReminderRuntimeStateInternal(
    id: string,
    patch: Partial<ReminderRuntimeState>
  ): ReminderRuleRecord | null {
    const row = this.driver.getFirstSync<RawReminderRow>(
      'SELECT * FROM reminder_rules WHERE id = ?',
      [id]
    );
    if (!row) return null;

    const prevState = parseStateJson(row.state_json);
    const nextState: ReminderRuntimeState = {
      ...prevState,
      ...patch,
    };
    const nextJson = JSON.stringify(nextState);
    if (nextJson !== row.state_json) {
      this.driver.runSync('UPDATE reminder_rules SET state_json = ? WHERE id = ?', [
        nextJson,
        id,
      ]);
    }
    return this.getReminderRuleById(id);
  }

  deleteReminderRuleInternal(id: string): ReminderRuleRecord | null {
    const existing = this.getReminderRuleById(id);
    if (!existing) return null;
    this.driver.runSync('DELETE FROM reminder_rules WHERE id = ?', [id]);
    return existing;
  }

  insertRawReminderRule(
    r: Record<string, unknown>,
    options?: { stripScheduledNotifications?: boolean }
  ): void {
    const libId = r.library_id ? String(r.library_id) : null;
    if (libId) {
      const exists = this.driver.getFirstSync<{ id: string }>(
        'SELECT id FROM libraries WHERE id = ?',
        [libId]
      );
      if (!exists) return;
    }

    let stateObj = parseStateJson(String(r.state_json ?? '{}'));
    if (options?.stripScheduledNotifications) {
      const copy = { ...stateObj };
      delete copy.scheduledNotifications;
      stateObj = copy;
    }

    this.driver.runSync(
      `INSERT OR REPLACE INTO reminder_rules (
         id, library_id, title, is_enabled, schedule_type, weekdays_json, time_hhmm,
         mode, period, metric_type, metric_field_key, date_field_key, target_value,
         check_prompt, remind_text, state_json, sort_order, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(r.id),
        libId,
        String(r.title ?? '提醒规则'),
        Number(r.is_enabled ?? 1),
        r.schedule_type === 'weekly' ? 'weekly' : 'daily',
        String(r.weekdays_json ?? '[]'),
        normalizeTimeHHmm(String(r.time_hhmm ?? '21:00'), '21:00'),
        r.mode === 'ai_prompt' ? 'ai_prompt' : 'local_habit',
        r.period === 'week' ? 'week' : 'day',
        r.metric_type === 'sum' ? 'sum' : 'count',
        r.metric_field_key ? String(r.metric_field_key) : null,
        r.date_field_key ? String(r.date_field_key) : null,
        Number(r.target_value ?? 1) || 1,
        String(r.check_prompt ?? ''),
        String(r.remind_text ?? ''),
        JSON.stringify(stateObj),
        Number(r.sort_order ?? 0),
        Number(r.created_at ?? Date.now()),
        Number(r.updated_at ?? Date.now()),
      ]
    );
  }
}
