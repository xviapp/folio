import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { runReminderCheckAgent } from '../src/ai/agents';
import { OmniRepository } from '../src/db/repository';
import {
  sanitizeReadOnlySql,
  type SqlParam,
  type SyncSqlDriver,
} from '../src/db/types';
import {
  type NotificationAdapter,
  type NotificationScheduleInput,
  syncAllReminderNotifications,
} from '../src/engine/notification-scheduler';
import {
  dismissReminderForCurrentPeriod,
  evaluateAiPromptRule,
  evaluateLocalHabitRuleSync,
  refreshAllReminderEvaluations,
} from '../src/engine/reminder-engine';

function createNodeSqliteDriver(): { driver: SyncSqlDriver; db: DatabaseSync } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  let inTx = false;

  const driver: SyncSqlDriver = {
    execSync(sql: string) {
      db.exec(sql);
    },
    runSync(sql: string, params: SqlParam[] = []) {
      db.prepare(sql).run(...params);
    },
    getAllSync<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): T[] {
      return db.prepare(sql).all(...params) as unknown as T[];
    },
    getFirstSync<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): T | null {
      const row = db.prepare(sql).get(...params) as unknown as T | undefined;
      return row ?? null;
    },
    withTransactionSync<T>(fn: () => T): T {
      const outer = inTx;
      if (!outer) {
        db.exec('BEGIN TRANSACTION;');
        inTx = true;
      }
      try {
        const res = fn();
        if (!outer) {
          db.exec('COMMIT;');
          inTx = false;
        }
        return res;
      } catch (err) {
        if (!outer) {
          db.exec('ROLLBACK;');
          inTx = false;
        }
        throw err;
      }
    },
    queryReadOnlySync<T = Record<string, unknown>>(sql: string): T[] {
      const safe = sanitizeReadOnlySql(sql);
      db.exec('PRAGMA query_only = ON;');
      try {
        return db.prepare(safe).all() as unknown as T[];
      } finally {
        db.exec('PRAGMA query_only = OFF;');
      }
    },
  };

  return { driver, db };
}

function createSeededRepo() {
  const ctx = createNodeSqliteDriver();
  const repo = new OmniRepository(ctx.driver);
  repo.seedIfEmpty();
  return { repo, ...ctx };
}

function createMockNotificationAdapter(initialPermission: 'granted' | 'denied' = 'granted') {
  let perm = initialPermission;
  let seq = 0;
  const scheduled = new Map<string, NotificationScheduleInput>();
  const canceledIds: string[] = [];

  const adapter: NotificationAdapter = {
    async getPermissionStatus() {
      return perm;
    },
    async requestPermission() {
      perm = 'granted';
      return perm;
    },
    async scheduleAtDate(input) {
      seq += 1;
      const id = `os_notif_${seq}`;
      scheduled.set(id, input);
      return id;
    },
    async cancelScheduled(notificationId) {
      scheduled.delete(notificationId);
      canceledIds.push(notificationId);
    },
  };

  return {
    adapter,
    scheduled,
    canceledIds,
    setPermission(next: 'granted' | 'denied') {
      perm = next;
    },
  };
}

describe('1. Reminder rules store, cascades, ArchitectPlan undo & backup round-trip', () => {
  it('supports CRUD, disabled-library filtering, library delete cascade + undo, ArchitectPlan undo, and clean v2 backup round-trip', () => {
    const { repo } = createSeededRepo();

    const readRuleId = repo.upsertReminderRule({
      librarySlug: 'reading_logs',
      title: '每日睡前阅读',
      scheduleType: 'daily',
      timeHHmm: '21:30',
      mode: 'local_habit',
      period: 'day',
      metricType: 'count',
      targetValue: 1,
      remindText: '读两页书再睡吧',
    });

    const globalRuleId = repo.upsertReminderRule({
      librarySlug: null,
      title: 'Rust 学习日程检查',
      scheduleType: 'weekly',
      weekdays: [1, 3, 5, 5],
      timeHHmm: '22:00',
      mode: 'ai_prompt',
      checkPrompt: '今天没有学习 Rust 的话温和提醒我',
    });

    const allRules = repo.listReminderRules();
    assert.equal(allRules.length, 2);
    const readRule = repo.getReminderRuleById(readRuleId)!;
    assert.equal(readRule.librarySlug, 'reading_logs');
    assert.equal(readRule.libraryName, '阅读记录');
    const globalRule = repo.getReminderRuleById(globalRuleId)!;
    assert.equal(globalRule.libraryId, null);
    assert.deepEqual(globalRule.weekdays, [1, 3, 5]);

    // Disabling a library hides its reminder rules from enabledOnly queries while preserving global rules
    repo.setLibraryPreferences('reading_logs', { isEnabled: false });
    assert.deepEqual(
      repo.listReminderRules({ enabledOnly: true }).map((r) => r.id),
      [globalRuleId]
    );
    repo.setLibraryPreferences('reading_logs', { isEnabled: true });
    assert.equal(repo.listReminderRules({ enabledOnly: true }).length, 2);

    // Simulate OS scheduled notification handles stored in state_json
    repo.patchReminderRuntimeState(readRuleId, {
      scheduledNotifications: [
        { dateKey: '2026-11-30', timeHHmm: '21:30', notificationId: 'stale_handle_1' },
      ],
    });

    // Deleting library cascades reminder_rules, and undoSnapshot restores them without stale notification handles
    repo.deleteLibrary('reading_logs');
    assert.equal(repo.getReminderRuleById(readRuleId), null);
    const delSnap = repo
      .listSnapshots()
      .find((s) => !s.undone && s.actionSummary.includes('阅读记录'))!;
    repo.undoSnapshot(delSnap.id);

    const restoredReadRule = repo.getReminderRuleById(readRuleId)!;
    assert.ok(restoredReadRule);
    assert.equal(restoredReadRule.title, '每日睡前阅读');
    assert.equal(restoredReadRule.state.scheduledNotifications, undefined);

    // ArchitectPlan creates/updates reminderRules and supports full atomic undo
    repo.applyArchitectPlan({
      summary: '调整阅读提醒时间并新增运动分类与打卡提醒',
      libraries: [
        {
          slug: 'workouts',
          name: '运动打卡',
          description: '日常锻炼记录',
          icon: '🏃',
          color: 'amber',
          fields: [
            { key: 'sport', label: '项目', type: 'text', required: true },
            { key: 'minutes', label: '时长', type: 'number', required: true, unit: '分钟' },
          ],
          views: {
            card: {
              titleFieldKey: 'sport',
              footerMetricKeys: ['minutes'],
              sortDir: 'desc',
              highlightRules: [],
            },
          },
        },
      ],
      dashboardWidgets: [],
      reminderRules: [
        {
          librarySlug: 'reading_logs',
          title: '每日睡前阅读',
          scheduleType: 'daily',
          weekdays: [],
          timeHHmm: '22:15',
          mode: 'local_habit',
          period: 'day',
          metricType: 'count',
          targetValue: 1,
          checkPrompt: '',
          remindText: '更新后的睡前阅读提醒',
        },
        {
          librarySlug: 'workouts',
          title: '每周运动 120 分钟',
          scheduleType: 'weekly',
          weekdays: [2, 4, 6],
          timeHHmm: '20:00',
          mode: 'local_habit',
          period: 'week',
          metricType: 'sum',
          metricFieldKey: 'minutes',
          targetValue: 120,
          checkPrompt: '',
          remindText: '',
        },
      ],
    });

    assert.equal(repo.listReminderRules().length, 3);
    assert.equal(repo.getReminderRuleById(readRuleId)?.timeHHmm, '22:15');
    assert.equal(repo.listReminderRules({ librarySlugs: ['workouts'] }).length, 1);

    const archSnap = repo
      .listSnapshots()
      .find((s) => !s.undone && s.actionSummary.includes('调整阅读提醒时间'))!;
    repo.undoSnapshot(archSnap.id);

    assert.equal(repo.listReminderRules().length, 2);
    assert.equal(repo.getReminderRuleById(readRuleId)?.timeHHmm, '21:30');
    assert.equal(repo.listReminderRules({ librarySlugs: ['workouts'] }).length, 0);

    // Export & Import round-trip strips device-local scheduledNotifications
    repo.patchReminderRuntimeState(globalRuleId, {
      periodKey: '2026-11-30',
      status: 'achieved',
      headline: '今日 Rust 已完成',
      scheduledNotifications: [
        { dateKey: '2026-12-02', timeHHmm: '22:00', notificationId: 'device_local_99' },
      ],
    });

    const bundle = repo.exportBackupBundle();
    assert.equal(bundle.reminderRules?.length, 2);
    assert.ok(
      bundle.reminderRules?.every((r) => {
        const parsed = JSON.parse(String(r.state_json ?? '{}')) as Record<string, unknown>;
        return !('scheduledNotifications' in parsed);
      }),
      'Exported backup must strip device-local scheduledNotifications'
    );

    const freshCtx = createNodeSqliteDriver();
    const freshRepo = new OmniRepository(freshCtx.driver);
    freshRepo.importBackupBundle(bundle);
    assert.equal(freshRepo.listReminderRules().length, 2);
    assert.equal(freshRepo.getReminderRuleById(globalRuleId)?.state.status, 'achieved');
    assert.equal(
      freshRepo.getReminderRuleById(globalRuleId)?.state.scheduledNotifications,
      undefined
    );
  });
});

describe('2. Local habit evaluation (count / sum / daily / weekly) & consecutive Streak', () => {
  it('computes cross-month daily count streaks and weekly sum progress accurately', () => {
    const { repo } = createSeededRepo();
    const book = repo.listHydratedEntries('books')[0]!;

    // Clear seeded reading_logs so we control exact dates
    for (const existing of repo.listHydratedEntries('reading_logs')) {
      repo.deleteEntry(existing.id);
    }

    const dailyRuleId = repo.upsertReminderRule({
      librarySlug: 'reading_logs',
      title: '每日阅读打卡',
      scheduleType: 'daily',
      timeHHmm: '21:00',
      mode: 'local_habit',
      period: 'day',
      metricType: 'count',
      targetValue: 1,
    });

    // Log 3 consecutive days across Oct -> Nov boundary: 2026-10-30, 2026-10-31, 2026-11-01
    for (const d of ['2026-10-30', '2026-10-31', '2026-11-01']) {
      repo.createEntry(
        'reading_logs',
        { book: [book.id], read_date: d, duration_min: 25, end_page: 50, note: `打卡 ${d}` },
        { skipTimelineSync: true }
      );
    }

    const rule = repo.getReminderRuleById(dailyRuleId)!;

    // On 2026-11-02 at 18:00 (before 21:00): status is 'pending', preserving 3-day streak
    const beforeTime = evaluateLocalHabitRuleSync(
      repo,
      rule,
      new Date(2026, 10, 2, 18, 0, 0)
    );
    assert.equal(beforeTime.status, 'pending');
    assert.equal(beforeTime.streakCount, 3);

    // On 2026-11-02 at 21:05 (after 21:00, still unlogged): status transitions to 'remind'
    const afterTime = evaluateLocalHabitRuleSync(
      repo,
      rule,
      new Date(2026, 10, 2, 21, 5, 0)
    );
    assert.equal(afterTime.status, 'remind');
    assert.equal(afterTime.streakCount, 3);
    assert.ok(afterTime.message.includes('已连续坚持 3 天'));

    // Log today's entry (2026-11-02): immediately transitions to 'achieved' with 4-day streak!
    repo.createEntry(
      'reading_logs',
      {
        book: [book.id],
        read_date: '2026-11-02',
        duration_min: 35,
        end_page: 80,
        note: '第四天连续阅读',
      },
      { skipTimelineSync: true }
    );

    const achieved = evaluateLocalHabitRuleSync(
      repo,
      repo.getReminderRuleById(dailyRuleId)!,
      new Date(2026, 10, 2, 21, 10, 0)
    );
    assert.equal(achieved.status, 'achieved');
    assert.equal(achieved.streakCount, 4);
    assert.ok(achieved.message.includes('已连续达标 4 天'));

    // Weekly sum rule: target >= 60 minutes per week
    const weeklyRuleId = repo.upsertReminderRule({
      librarySlug: 'reading_logs',
      title: '每周阅读 60 分钟',
      scheduleType: 'daily',
      timeHHmm: '20:00',
      mode: 'local_habit',
      period: 'week',
      metricType: 'sum',
      metricFieldKey: 'duration_min',
      targetValue: 60,
    });

    // Previous ISO week (2026-10-26..2026-11-01) has 25*3 = 75 min (>= 60, 1 week streak).
    // Current ISO week starting Monday 2026-11-02 has 35 min (< 60).
    const weeklyMid = evaluateLocalHabitRuleSync(
      repo,
      repo.getReminderRuleById(weeklyRuleId)!,
      new Date(2026, 10, 3, 20, 30, 0)
    );
    assert.equal(weeklyMid.status, 'remind');
    assert.equal(weeklyMid.currentValue, 35);
    assert.equal(weeklyMid.streakCount, 1);
    assert.ok(weeklyMid.message.includes('35/60分钟'));

    // Add 30 more minutes on 2026-11-03 -> weekly total 65 >= 60 -> 2 consecutive weeks!
    repo.createEntry(
      'reading_logs',
      {
        book: [book.id],
        read_date: '2026-11-03',
        duration_min: 30,
        end_page: 110,
        note: '本周达标',
      },
      { skipTimelineSync: true }
    );
    const weeklyDone = evaluateLocalHabitRuleSync(
      repo,
      repo.getReminderRuleById(weeklyRuleId)!,
      new Date(2026, 10, 3, 20, 35, 0)
    );
    assert.equal(weeklyDone.status, 'achieved');
    assert.equal(weeklyDone.currentValue, 65);
    assert.equal(weeklyDone.streakCount, 2);
    assert.ok(weeklyDone.message.includes('已连续达标 2 周'));
  });
});

describe('3. AI prompt evaluation, SQLite cursor caching, SQL tool loop & offline fallback', () => {
  it('gates AI calls by schedule time, deduplicates via persistent SQLite cursor, degrades offline, and runs read-only SQL check agent', async () => {
    const { repo } = createSeededRepo();

    const aiRuleId = repo.upsertReminderRule({
      librarySlug: null,
      title: 'Rust 学习检查',
      scheduleType: 'weekly',
      weekdays: [1, 2, 3, 4, 5], // Mon..Fri
      timeHHmm: '21:00',
      mode: 'ai_prompt',
      checkPrompt: '今天如果没有学习 Rust 的记录就提醒我，学了就夸我一句',
      remindText: '今晚还没学 Rust 哦',
    });

    let aiCalls = 0;
    const mockAiRunner = async () => {
      aiCalls += 1;
      const posts = repo.listTimelinePosts({ occurredDate: '2026-11-30' });
      const studiedRust = posts.some((p) => p.narrative.includes('Rust'));
      return studiedRust
        ? {
            status: 'achieved' as const,
            headline: '今日 Rust 已打卡',
            message: '借用检查器掌握得越来越稳了，继续保持！',
          }
        : {
            status: 'remind' as const,
            headline: '今天还没学 Rust',
            message: '哪怕看 15 分钟生命周期小节也是进步，去记一笔吧。',
          };
    };

    // 1. Sunday 2026-11-29 22:00 (not in Mon..Fri): 0 AI calls
    const sundayRes = await evaluateAiPromptRule(repo, aiRuleId, {
      now: new Date(2026, 10, 29, 22, 0, 0),
      hasApiKeyOverride: true,
      aiRunner: mockAiRunner,
    });
    assert.equal(aiCalls, 0);
    assert.equal(sundayRes?.status, 'pending');

    // 2. Monday 2026-11-30 19:30 (before 21:00): 0 AI calls
    const earlyMonRes = await evaluateAiPromptRule(repo, aiRuleId, {
      now: new Date(2026, 10, 30, 19, 30, 0),
      hasApiKeyOverride: true,
      aiRunner: mockAiRunner,
    });
    assert.equal(aiCalls, 0);
    assert.equal(earlyMonRes?.status, 'pending');

    // 3. Offline / no API Key at 21:05: degrades gracefully with isOfflineFallback=true
    const offlineRes = await evaluateAiPromptRule(repo, aiRuleId, {
      now: new Date(2026, 10, 30, 21, 5, 0),
      hasApiKeyOverride: false,
      aiRunner: mockAiRunner,
    });
    assert.equal(aiCalls, 0);
    assert.equal(offlineRes?.status, 'remind');
    assert.equal(offlineRes?.message, '今晚还没学 Rust 哦');
    assert.equal(repo.getReminderRuleById(aiRuleId)?.state.isOfflineFallback, true);

    // 4. API Key connected at 21:06: automatically upgrades offline fallback -> real AI check (1 call)
    const firstAiRes = await evaluateAiPromptRule(repo, aiRuleId, {
      now: new Date(2026, 10, 30, 21, 6, 0),
      hasApiKeyOverride: true,
      aiRunner: mockAiRunner,
    });
    assert.equal(aiCalls, 1);
    assert.equal(firstAiRes?.status, 'remind');
    assert.equal(firstAiRes?.headline, '今天还没学 Rust');
    assert.equal(repo.getReminderRuleById(aiRuleId)?.state.isOfflineFallback, false);

    // 5. Repeated checks while SQLite data has NOT changed -> 0 extra AI calls!
    const cachedRes = await refreshAllReminderEvaluations(repo, {
      now: new Date(2026, 10, 30, 21, 30, 0),
      hasApiKeyOverride: true,
      aiRunner: mockAiRunner,
    });
    assert.equal(aiCalls, 1, 'Unchanged SQLite cursor must hit cache with 0 duplicate AI calls');
    assert.equal(cachedRes.find((v) => v.rule.id === aiRuleId)?.status, 'remind');

    // 6. User logs a Rust timeline post -> SQLite cursor advances -> re-evaluates to 'achieved'!
    repo.createTimelinePost({
      rawInput: '晚上精读了 Rust 生命周期与 trait 对象 40 分钟',
      narrative: '晚上精读了 Rust 生命周期与 trait 对象 40 分钟',
      occurredDate: '2026-11-30',
      status: 'organized',
    });

    const afterStudyRes = await evaluateAiPromptRule(repo, aiRuleId, {
      now: new Date(2026, 10, 30, 22, 15, 0),
      hasApiKeyOverride: true,
      aiRunner: mockAiRunner,
    });
    assert.equal(aiCalls, 2);
    assert.equal(afterStudyRes?.status, 'achieved');
    assert.equal(afterStudyRes?.headline, '今日 Rust 已打卡');

    // 7. End-to-end runReminderCheckAgent executes read-only SQL tool & validates schema
    let capturedToolResult = '';
    const agentVerdict = await runReminderCheckAgent(repo, {
      title: 'Rust 学习检查',
      checkPrompt: '查询今日 v_timeline 是否有 Rust 记录',
      nowDateStr: '2026-11-30',
      nowTimeHHmm: '22:20',
      toolLoopRunner: async (opts) => {
        capturedToolResult = await opts.executeTool('execute_readonly_sql', {
          sql: "SELECT narrative FROM v_timeline WHERE occurred_date = '2026-11-30'",
        });
        return {
          finalContent: JSON.stringify({
            status: 'achieved',
            headline: 'Rust 生命周期已学完',
            message: '40 分钟深度学习非常扎实！',
          }),
          lastReasoning: '',
        };
      },
    });
    assert.ok(capturedToolResult.includes('Rust 生命周期'));
    assert.equal(agentVerdict.status, 'achieved');
    assert.equal(agentVerdict.headline, 'Rust 生命周期已学完');
  });
});

describe('4. Rolling 7-day OS notification scheduler & instant today-cancellation', () => {
  it('schedules 7 single-date slots, cancels ONLY today when achieved or dismissed, and cleans up on disable', async () => {
    const { repo } = createSeededRepo();
    const book = repo.listHydratedEntries('books')[0]!;
    for (const existing of repo.listHydratedEntries('reading_logs')) {
      repo.deleteEntry(existing.id);
    }

    const ruleId = repo.upsertReminderRule({
      librarySlug: 'reading_logs',
      title: '睡前阅读',
      scheduleType: 'daily',
      timeHHmm: '21:30',
      mode: 'local_habit',
      period: 'day',
      metricType: 'count',
      targetValue: 1,
    });

    const mockNotif = createMockNotificationAdapter('granted');
    const morningNow = new Date(2026, 10, 30, 10, 0, 0); // 2026-11-30 10:00

    // 1. Initial sync schedules 7 future single-date slots (2026-11-30 .. 2026-12-06)
    await syncAllReminderNotifications(repo, {
      now: morningNow,
      adapter: mockNotif.adapter,
    });
    assert.equal(mockNotif.scheduled.size, 7);
    const initialSlots = repo.getReminderRuleById(ruleId)!.state.scheduledNotifications!;
    assert.equal(initialSlots.length, 7);
    const todaySlot = initialSlots.find((s) => s.dateKey === '2026-11-30')!;
    assert.ok(todaySlot);

    // 2. Idempotent re-sync when nothing changed schedules 0 and cancels 0
    await syncAllReminderNotifications(repo, {
      now: morningNow,
      adapter: mockNotif.adapter,
    });
    assert.equal(mockNotif.scheduled.size, 7);
    assert.equal(mockNotif.canceledIds.length, 0);

    // 3. User logs reading at 15:00 (before 21:30!) -> today's alarm is canceled, next 6 days stay intact!
    const createdEntryId = repo.createEntry(
      'reading_logs',
      {
        book: [book.id],
        read_date: '2026-11-30',
        duration_min: 30,
        end_page: 95,
        note: '下午提前读完',
      },
      { skipTimelineSync: true }
    );

    await syncAllReminderNotifications(repo, {
      now: new Date(2026, 10, 30, 15, 0, 0),
      adapter: mockNotif.adapter,
    });

    assert.equal(mockNotif.scheduled.size, 6);
    assert.deepEqual(mockNotif.canceledIds, [todaySlot.notificationId]);
    const remainingDates = repo
      .getReminderRuleById(ruleId)!
      .state.scheduledNotifications!.map((s) => s.dateKey);
    assert.equal(remainingDates.includes('2026-11-30'), false);
    assert.equal(remainingDates.includes('2026-12-01'), true);
    assert.equal(remainingDates.length, 6);

    // 4. Delete entry (un-achieve today) -> today's 21:30 slot is re-scheduled; then dismiss for period cancels today again
    repo.deleteEntry(createdEntryId);
    await syncAllReminderNotifications(repo, {
      now: new Date(2026, 10, 30, 16, 0, 0),
      adapter: mockNotif.adapter,
    });
    assert.equal(mockNotif.scheduled.size, 7);

    dismissReminderForCurrentPeriod(repo, ruleId, new Date(2026, 10, 30, 16, 5, 0));
    await syncAllReminderNotifications(repo, {
      now: new Date(2026, 10, 30, 16, 5, 0),
      adapter: mockNotif.adapter,
    });
    assert.equal(mockNotif.scheduled.size, 6, 'Dismissing today must cancel today slot while keeping tomorrow');

    // 5. Turning off the rule cancels all remaining 6 future slots
    repo.setReminderRuleEnabled(ruleId, false);
    await syncAllReminderNotifications(repo, {
      now: new Date(2026, 10, 30, 16, 10, 0),
      adapter: mockNotif.adapter,
    });
    assert.equal(mockNotif.scheduled.size, 0);
    assert.deepEqual(repo.getReminderRuleById(ruleId)!.state.scheduledNotifications, []);
  });
});
