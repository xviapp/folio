import type {
  ReminderRuleRecord,
  ScheduledNotificationSlot,
} from '@/db/models';
import type { OmniRepository } from '@/db/repository';
import {
  buildLocalDateTimeTimestamp,
  formatLocalDate,
  shiftLocalDate,
} from '@/engine/date';
import {
  type EvaluatedReminderView,
  getReminderCurrentViewSync,
  isRuleScheduledOnDate,
} from '@/engine/reminder-engine';

export type NotificationPermissionState =
  | 'granted'
  | 'denied'
  | 'undetermined'
  | 'unsupported';

export interface NotificationScheduleInput {
  title: string;
  body: string;
  triggerTimestamp: number;
  data?: Record<string, unknown>;
}

export interface NotificationAdapter {
  getPermissionStatus(): Promise<NotificationPermissionState>;
  requestPermission(): Promise<NotificationPermissionState>;
  scheduleAtDate(input: NotificationScheduleInput): Promise<string>;
  cancelScheduled(notificationId: string): Promise<void>;
  subscribeResponse?(onTap: (data: Record<string, unknown>) => void): () => void;
}

export interface DesiredNotificationSlot {
  dateKey: string;
  timeHHmm: string;
  triggerTimestamp: number;
  title: string;
  body: string;
  signature: string;
}

const REMINDER_CHANNEL_ID = 'folio-reminders';
let handlerInitialized = false;

function isWebOrNodeTestEnv(): boolean {
  if (typeof process !== 'undefined' && process.versions?.node && typeof window === 'undefined') {
    return true;
  }
  if (typeof document !== 'undefined') {
    return true;
  }
  return false;
}

const noopAdapter: NotificationAdapter = {
  async getPermissionStatus() {
    return 'unsupported';
  },
  async requestPermission() {
    return 'unsupported';
  },
  async scheduleAtDate() {
    return '';
  },
  async cancelScheduled() {},
};

let cachedNativeAdapter: NotificationAdapter | null = null;

export function getPlatformNotificationAdapter(): NotificationAdapter {
  if (isWebOrNodeTestEnv()) {
    return noopAdapter;
  }
  if (cachedNativeAdapter) {
    return cachedNativeAdapter;
  }

  cachedNativeAdapter = {
    async getPermissionStatus(): Promise<NotificationPermissionState> {
      try {
        const Notifications = await import('expo-notifications');
        const perm = await Notifications.getPermissionsAsync();
        if (perm.granted) return 'granted';
        if (perm.status === 'denied') return 'denied';
        return 'undetermined';
      } catch {
        return 'unsupported';
      }
    },

    async requestPermission(): Promise<NotificationPermissionState> {
      try {
        const Notifications = await import('expo-notifications');
        await ensureNativeChannelAndHandler(Notifications);
        const perm = await Notifications.requestPermissionsAsync();
        if (perm.granted) return 'granted';
        if (perm.status === 'denied') return 'denied';
        return 'undetermined';
      } catch {
        return 'unsupported';
      }
    },

    async scheduleAtDate(input: NotificationScheduleInput): Promise<string> {
      const Notifications = await import('expo-notifications');
      await ensureNativeChannelAndHandler(Notifications);
      return Notifications.scheduleNotificationAsync({
        content: {
          title: input.title,
          body: input.body,
          sound: 'default',
          data: input.data,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: input.triggerTimestamp,
          channelId: REMINDER_CHANNEL_ID,
        },
      });
    },

    async cancelScheduled(notificationId: string): Promise<void> {
      if (!notificationId) return;
      try {
        const Notifications = await import('expo-notifications');
        await Notifications.cancelScheduledNotificationAsync(notificationId);
      } catch {
        // 忽略已过期或系统已清除的通知句柄异常
      }
    },

    subscribeResponse(onTap: (data: Record<string, unknown>) => void): () => void {
      let sub: { remove: () => void } | null = null;
      let disposed = false;
      void import('expo-notifications')
        .then(async (Notifications) => {
          if (disposed) return;
          await ensureNativeChannelAndHandler(Notifications);
          if (disposed) return;
          sub = Notifications.addNotificationResponseReceivedListener((response) => {
            const rawData = response.notification.request.content.data;
            if (rawData && typeof rawData === 'object') {
              onTap(rawData as Record<string, unknown>);
            } else {
              onTap({});
            }
          });
        })
        .catch(() => {});

      return () => {
        disposed = true;
        sub?.remove();
      };
    },
  };

  return cachedNativeAdapter;
}

async function ensureNativeChannelAndHandler(
  Notifications: typeof import('expo-notifications')
): Promise<void> {
  if (!handlerInitialized) {
    handlerInitialized = true;
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  }
  try {
    await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
      name: '定期提醒与打卡',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
    });
  } catch {
    // iOS 无需通知渠道，忽略即可
  }
}

export function buildNotificationBodyForRule(rule: ReminderRuleRecord): string {
  if (rule.remindText.trim()) {
    return rule.remindText.trim();
  }
  if (rule.mode === 'ai_prompt') {
    return '到时间回顾今日计划与打卡情况啦';
  }
  return rule.libraryName
    ? `记得完成「${rule.libraryName}」打卡记录哦`
    : `记得完成「${rule.title}」打卡记录哦`;
}

/**
 * 推算单条规则未来 horizonDays 天内应注册的单次通知时间槽：
 * - 若今天已达成（achieved）、AI 判定跳过（skip）或已被用户点免打扰，自动剔除今天的通知槽位，保留明后天通知。
 */
export function computeUpcomingNotificationSlots(
  rule: ReminderRuleRecord,
  view: EvaluatedReminderView,
  now: Date = new Date(),
  horizonDays = 7
): DesiredNotificationSlot[] {
  if (!rule.isEnabled) return [];

  const todayStr = formatLocalDate(now);
  const nowMs = now.getTime();
  const title = rule.libraryIcon ? `${rule.libraryIcon} ${rule.title}` : rule.title;
  const body = buildNotificationBodyForRule(rule);

  const slots: DesiredNotificationSlot[] = [];
  for (let offset = 0; offset < horizonDays; offset++) {
    const dateKey = offset === 0 ? todayStr : shiftLocalDate(todayStr, offset);
    if (!isRuleScheduledOnDate(rule, dateKey)) {
      continue;
    }

    if (offset === 0) {
      const suppressToday =
        view.status === 'achieved' || view.status === 'skip' || view.isDismissed;
      if (suppressToday) {
        continue;
      }
    }

    const triggerTs = buildLocalDateTimeTimestamp(dateKey, rule.timeHHmm);
    if (!triggerTs || triggerTs <= nowMs + 3_000) {
      continue;
    }

    const signature = `${dateKey}@${rule.timeHHmm}|${title}|${body}`;
    slots.push({
      dateKey,
      timeHHmm: rule.timeHHmm,
      triggerTimestamp: triggerTs,
      title,
      body,
      signature,
    });
  }

  return slots;
}

function makeStoredSlotKey(slot: ScheduledNotificationSlot, rule: ReminderRuleRecord): string {
  const title = rule.libraryIcon ? `${rule.libraryIcon} ${rule.title}` : rule.title;
  const body = buildNotificationBodyForRule(rule);
  return `${slot.dateKey}@${slot.timeHHmm}|${title}|${body}`;
}

export async function cancelNotificationSlots(
  slots: readonly ScheduledNotificationSlot[] | undefined,
  adapter: NotificationAdapter = getPlatformNotificationAdapter()
): Promise<void> {
  if (!slots || slots.length === 0) return;
  for (const s of slots) {
    if (s.notificationId) {
      await adapter.cancelScheduled(s.notificationId);
    }
  }
}

/**
 * 将数据库中的所有提醒规则与本机系统定时通知做增量对齐：
 * - 自动清理关闭/停用分类/已过期/今日已打卡达成的通知；
 * - 为未来 7 天内缺失的时间槽补齐单次定时通知。
 */
export async function syncAllReminderNotifications(
  repo: OmniRepository,
  options?: {
    now?: Date;
    adapter?: NotificationAdapter;
  }
): Promise<void> {
  const now = options?.now ?? new Date();
  const adapter = options?.adapter ?? getPlatformNotificationAdapter();
  const permission = await adapter.getPermissionStatus();
  const canSchedule = permission === 'granted';

  const allRules = repo.listReminderRules();
  const enabledRuleIds = new Set(
    repo.listReminderRules({ enabledOnly: true }).map((r) => r.id)
  );

  for (const rule of allRules) {
    const prevSlots = rule.state.scheduledNotifications ?? [];
    const isActive = canSchedule && enabledRuleIds.has(rule.id);

    if (!isActive) {
      if (prevSlots.length > 0) {
        await cancelNotificationSlots(prevSlots, adapter);
        repo.patchReminderRuntimeState(
          rule.id,
          { scheduledNotifications: [] },
          { silent: true }
        );
      }
      continue;
    }

    const view = getReminderCurrentViewSync(repo, rule, now);
    const desired = computeUpcomingNotificationSlots(rule, view, now, 7);
    const desiredBySig = new Map(desired.map((d) => [d.signature, d]));

    const keptSlots: ScheduledNotificationSlot[] = [];
    const keptSigs = new Set<string>();

    for (const prev of prevSlots) {
      const sig = prev.signature ?? makeStoredSlotKey(prev, rule);
      const matched = desiredBySig.get(sig);
      if (matched && !keptSigs.has(sig)) {
        keptSlots.push({ ...prev, signature: sig });
        keptSigs.add(sig);
      } else {
        await adapter.cancelScheduled(prev.notificationId);
      }
    }

    let changed = keptSlots.length !== prevSlots.length;
    for (const d of desired) {
      if (keptSigs.has(d.signature)) continue;
      const notifId = await adapter.scheduleAtDate({
        title: d.title,
        body: d.body,
        triggerTimestamp: d.triggerTimestamp,
        data: {
          reminderRuleId: rule.id,
          targetLibrarySlug: rule.librarySlug ?? undefined,
          dateKey: d.dateKey,
        },
      });
      if (notifId) {
        keptSlots.push({
          dateKey: d.dateKey,
          timeHHmm: d.timeHHmm,
          notificationId: notifId,
          signature: d.signature,
        });
        changed = true;
      }
    }

    if (changed) {
      repo.patchReminderRuntimeState(
        rule.id,
        { scheduledNotifications: keptSlots },
        { silent: true }
      );
    }
  }
}
