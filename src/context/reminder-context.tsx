import { type Href, useRouter } from 'expo-router';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { readAtRevision, useRepository } from '@/context/omni-context';
import type { ReminderRuleInput, ReminderRuleRecord } from '@/db/models';
import { formatLocalDate, formatLocalHHmm } from '@/engine/date';
import {
  cancelNotificationSlots,
  getPlatformNotificationAdapter,
  type NotificationPermissionState,
  syncAllReminderNotifications,
} from '@/engine/notification-scheduler';
import {
  dismissReminderForCurrentPeriod,
  evaluateAiPromptRule,
  type EvaluatedReminderView,
  getReminderCurrentViewSync,
  refreshAllReminderEvaluations,
} from '@/engine/reminder-engine';

export interface ReminderContextValue {
  rules: ReminderRuleRecord[];
  evaluatedViews: EvaluatedReminderView[];
  activeNudges: EvaluatedReminderView[];
  evaluatingRuleIds: ReadonlySet<string>;
  notificationPermission: NotificationPermissionState;
  requestNotificationPermission: () => Promise<NotificationPermissionState>;
  upsertRule: (input: ReminderRuleInput) => Promise<string>;
  toggleRuleEnabled: (ruleId: string, nextEnabled: boolean) => Promise<void>;
  deleteRule: (ruleId: string) => Promise<void>;
  dismissRuleForPeriod: (ruleId: string) => Promise<void>;
  runRuleCheckNow: (ruleId: string) => Promise<EvaluatedReminderView | null>;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

const ReminderContext = createContext<ReminderContextValue>({
  rules: [],
  evaluatedViews: [],
  activeNudges: [],
  evaluatingRuleIds: EMPTY_SET,
  notificationPermission: 'undetermined',
  requestNotificationPermission: async () => 'unsupported',
  upsertRule: async () => '',
  toggleRuleEnabled: async () => {},
  deleteRule: async () => {},
  dismissRuleForPeriod: async () => {},
  runRuleCheckNow: async () => null,
});

export function ReminderProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { ready, repo, revision, hasApiKey } = useRepository();

  const [clockKey, setClockKey] = useState(
    () => `${formatLocalDate()}@${formatLocalHHmm()}`
  );
  const [evaluatingRuleIds, setEvaluatingRuleIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [notificationPermission, setNotificationPermission] =
    useState<NotificationPermissionState>('undetermined');

  const mountedRef = useRef(true);
  const syncInFlightRef = useRef(false);
  const pendingResyncRef = useRef(false);
  const repoRef = useRef(repo);

  useEffect(() => {
    repoRef.current = repo;
  }, [repo]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 初始化读取通知权限，并监听系统通知点击跳回今日日常页
  useEffect(() => {
    const adapter = getPlatformNotificationAdapter();
    void adapter.getPermissionStatus().then((status) => {
      if (mountedRef.current) {
        setNotificationPermission(status);
      }
    });

    const unsubTap = adapter.subscribeResponse?.((data) => {
      const targetSlug =
        typeof data.targetLibrarySlug === 'string' ? data.targetLibrarySlug : '';
      const today = formatLocalDate();
      if (targetSlug) {
        router.push(`/library/${targetSlug}` as Href);
      } else {
        router.navigate(`/(tabs)?date=${today}&t=${Date.now()}` as Href);
      }
    });

    return () => {
      unsubTap?.();
    };
  }, [router]);

  // 分钟级时钟与前后台恢复监听：保证停留页面跨过提醒时刻（如 21:00）也能准时浮出提醒卡片
  useEffect(() => {
    const refreshClock = () => {
      if (!mountedRef.current) return;
      const next = `${formatLocalDate()}@${formatLocalHHmm()}`;
      setClockKey((prev) => (prev === next ? prev : next));
    };

    const interval = setInterval(refreshClock, 30_000);
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refreshClock();
        const adapter = getPlatformNotificationAdapter();
        void adapter.getPermissionStatus().then((status) => {
          if (mountedRef.current) {
            setNotificationPermission(status);
          }
        });
      }
    });

    return () => {
      clearInterval(interval);
      appStateSub.remove();
    };
  }, []);

  const triggerBackgroundSync = useCallback(async () => {
    const activeRepo = repoRef.current;
    if (!activeRepo) return;
    if (syncInFlightRef.current) {
      pendingResyncRef.current = true;
      return;
    }

    syncInFlightRef.current = true;
    try {
      do {
        pendingResyncRef.current = false;
        const currentRepo = repoRef.current;
        if (!currentRepo) break;
        await refreshAllReminderEvaluations(currentRepo);
        await syncAllReminderNotifications(currentRepo);
      } while (pendingResyncRef.current && mountedRef.current);
    } finally {
      syncInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!ready || !repo) return;
    void revision;
    void hasApiKey;
    void clockKey;
    void triggerBackgroundSync();
  }, [ready, repo, revision, hasApiKey, clockKey, triggerBackgroundSync]);

  const requestNotificationPermission = useCallback(async (): Promise<NotificationPermissionState> => {
    const adapter = getPlatformNotificationAdapter();
    const next = await adapter.requestPermission();
    if (mountedRef.current) {
      setNotificationPermission(next);
    }
    if (next === 'granted') {
      void triggerBackgroundSync();
    }
    return next;
  }, [triggerBackgroundSync]);

  const upsertRule = useCallback(
    async (input: ReminderRuleInput): Promise<string> => {
      const activeRepo = repoRef.current;
      if (!activeRepo) return '';
      const id = activeRepo.upsertReminderRule(input);
      if (input.isEnabled !== false && notificationPermission === 'undetermined') {
        await requestNotificationPermission();
      } else {
        void triggerBackgroundSync();
      }
      return id;
    },
    [notificationPermission, requestNotificationPermission, triggerBackgroundSync]
  );

  const toggleRuleEnabled = useCallback(
    async (ruleId: string, nextEnabled: boolean): Promise<void> => {
      const activeRepo = repoRef.current;
      if (!activeRepo) return;
      activeRepo.setReminderRuleEnabled(ruleId, nextEnabled);
      if (nextEnabled && notificationPermission === 'undetermined') {
        await requestNotificationPermission();
      } else {
        void triggerBackgroundSync();
      }
    },
    [notificationPermission, requestNotificationPermission, triggerBackgroundSync]
  );

  const deleteRule = useCallback(
    async (ruleId: string): Promise<void> => {
      const activeRepo = repoRef.current;
      if (!activeRepo) return;
      const removed = activeRepo.deleteReminderRule(ruleId);
      if (removed?.state.scheduledNotifications?.length) {
        await cancelNotificationSlots(removed.state.scheduledNotifications);
      }
    },
    []
  );

  const dismissRuleForPeriod = useCallback(
    async (ruleId: string): Promise<void> => {
      const activeRepo = repoRef.current;
      if (!activeRepo) return;
      dismissReminderForCurrentPeriod(activeRepo, ruleId);
      void triggerBackgroundSync();
    },
    [triggerBackgroundSync]
  );

  const runRuleCheckNow = useCallback(
    async (ruleId: string): Promise<EvaluatedReminderView | null> => {
      const activeRepo = repoRef.current;
      if (!activeRepo) return null;

      if (mountedRef.current) {
        setEvaluatingRuleIds((prev) => {
          const next = new Set(prev);
          next.add(ruleId);
          return next;
        });
      }

      try {
        const res = await evaluateAiPromptRule(activeRepo, ruleId, { force: true });
        void syncAllReminderNotifications(activeRepo);
        return res;
      } finally {
        if (mountedRef.current) {
          setEvaluatingRuleIds((prev) => {
            if (!prev.has(ruleId)) return prev;
            const next = new Set(prev);
            next.delete(ruleId);
            return next;
          });
        }
      }
    },
    []
  );

  const rules = useMemo(
    () => readAtRevision(repo, revision, (r) => r.listReminderRules(), []),
    [repo, revision]
  );

  const evaluatedViews = useMemo(
    () =>
      readAtRevision(
        repo,
        revision,
        (r) => {
          void clockKey;
          const now = new Date();
          return r
            .listReminderRules({ enabledOnly: true })
            .map((rule) => getReminderCurrentViewSync(r, rule, now));
        },
        []
      ),
    [repo, revision, clockKey]
  );

  const activeNudges = useMemo(
    () =>
      evaluatedViews
        .filter(
          (v) =>
            !v.isDismissed && (v.status === 'remind' || v.status === 'achieved')
        )
        .sort((a, b) => {
          if (a.status === b.status) return a.rule.sortOrder - b.rule.sortOrder;
          return a.status === 'remind' ? -1 : 1;
        }),
    [evaluatedViews]
  );

  const contextValue = useMemo<ReminderContextValue>(
    () => ({
      rules,
      evaluatedViews,
      activeNudges,
      evaluatingRuleIds,
      notificationPermission,
      requestNotificationPermission,
      upsertRule,
      toggleRuleEnabled,
      deleteRule,
      dismissRuleForPeriod,
      runRuleCheckNow,
    }),
    [
      rules,
      evaluatedViews,
      activeNudges,
      evaluatingRuleIds,
      notificationPermission,
      requestNotificationPermission,
      upsertRule,
      toggleRuleEnabled,
      deleteRule,
      dismissRuleForPeriod,
      runRuleCheckNow,
    ]
  );

  return (
    <ReminderContext.Provider value={contextValue}>
      {children}
    </ReminderContext.Provider>
  );
}

export function useReminders(): ReminderContextValue {
  return useContext(ReminderContext);
}
