import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AssistantScene } from '@/ai/agents';
import { getDeepSeekApiKey } from '@/ai/settings-store';
import { getPlatformSqlDriver } from '@/db/driver';
import type { LibraryRecord } from '@/db/models';
import { OmniRepository } from '@/db/repository';
import { createId } from '@/engine/id';
import {
  isTimelinePostOrganizing,
  organizePendingTimelinePosts,
  organizeTimelinePost,
  type OrganizePendingTimelinePostsResult,
  type OrganizeTimelinePostOutcome,
} from '@/engine/timeline-organizer';

export type OmniLaunchAction = 'text' | 'voice';

export interface OrganizeNotice {
  id: string;
  postId: string;
  text: string;
  snapshotId: string | null;
  movedToDate?: string | null;
  tone: 'success' | 'info' | 'error';
}

function formatMovedDateShort(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(month) || !Number.isFinite(day)) return isoDate;
  return `${month}月${day}日`;
}

export interface TimelineOrganizerContextValue {
  organizingPostIds: ReadonlySet<string>;
  batchOrganizing: boolean;
  batchProgress: { done: number; total: number } | null;
  lastOrganizeNotice: OrganizeNotice | null;
  dismissOrganizeNotice: () => void;
  organizePostInBackground: (
    postId: string,
    options?: { replaceExistingCreated?: boolean; useWebSearch?: boolean }
  ) => Promise<OrganizeTimelinePostOutcome>;
  organizeAllPendingInBackground: (options?: {
    useWebSearch?: boolean;
  }) => Promise<OrganizePendingTimelinePostsResult>;
}

export interface RepositoryContextValue {
  ready: boolean;
  error: string | null;
  persistWarning: string | null;
  dismissPersistWarning: () => void;
  repo: OmniRepository | null;
  libraries: LibraryRecord[];
  revision: number;
  hasApiKey: boolean;
  refreshApiKeyState: () => Promise<void>;
}

export interface OmniModalStateValue {
  omniModalVisible: boolean;
  omniScene: AssistantScene;
  omniTargetSlug?: string;
  omniInitialAction: OmniLaunchAction;
}

export interface OmniModalActionsValue {
  openOmniCapture: (
    targetSlug?: string,
    initialAction?: OmniLaunchAction,
    scene?: AssistantScene
  ) => void;
  closeOmniCapture: () => void;
}

const EMPTY_POST_ID_SET: ReadonlySet<string> = new Set();

const RepositoryContext = createContext<RepositoryContextValue>({
  ready: false,
  error: null,
  persistWarning: null,
  dismissPersistWarning: () => {},
  repo: null,
  libraries: [],
  revision: 0,
  hasApiKey: false,
  refreshApiKeyState: async () => {},
});

const WidgetRevisionContext = createContext<number>(0);

const TimelineOrganizerContext = createContext<TimelineOrganizerContextValue>({
  organizingPostIds: EMPTY_POST_ID_SET,
  batchOrganizing: false,
  batchProgress: null,
  lastOrganizeNotice: null,
  dismissOrganizeNotice: () => {},
  organizePostInBackground: async (postId) => ({
    ok: false,
    postId,
    reason: 'not_found',
    message: '数据库尚未就绪',
  }),
  organizeAllPendingInBackground: async () => ({
    total: 0,
    succeeded: 0,
    failed: 0,
    skipped: 0,
    aborted: false,
    outcomes: [],
  }),
});

const OmniModalStateContext = createContext<OmniModalStateValue>({
  omniModalVisible: false,
  omniScene: 'stats',
  omniTargetSlug: undefined,
  omniInitialAction: 'text',
});

const OmniModalActionsContext = createContext<OmniModalActionsValue>({
  openOmniCapture: () => {},
  closeOmniCapture: () => {},
});

/**
 * 拆分数据层（RepositoryContext）、后台时间线整理态（TimelineOrganizerContext）与全局助手弹窗态（OmniModalState / OmniModalActions）：
 * 打开/关闭 AI 分析与定制弹窗或后台自动整理进度更新不会触发无关底层业务页面整树重渲染。
 */
export function OmniProvider({ children }: { children: React.ReactNode }) {
  const [repo, setRepo] = useState<OmniRepository | null>(null);
  const [libraries, setLibraries] = useState<LibraryRecord[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [persistWarning, setPersistWarning] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [widgetRevision, setWidgetRevision] = useState(0);
  const [hasApiKey, setHasApiKey] = useState(false);

  const [organizingPostIds, setOrganizingPostIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [batchOrganizing, setBatchOrganizing] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [lastOrganizeNotice, setLastOrganizeNotice] = useState<OrganizeNotice | null>(null);

  const repoRef = useRef<OmniRepository | null>(null);
  const batchRunningRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    repoRef.current = repo;
  }, [repo]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [modalState, setModalState] = useState<OmniModalStateValue>({
    omniModalVisible: false,
    omniScene: 'stats',
    omniTargetSlug: undefined,
    omniInitialAction: 'text',
  });

  const refreshApiKeyState = useCallback(async () => {
    const key = await getDeepSeekApiKey();
    if (mountedRef.current) {
      setHasApiKey(Boolean(key));
    }
  }, []);

  const dismissPersistWarning = useCallback(() => {
    setPersistWarning(null);
  }, []);

  const dismissOrganizeNotice = useCallback(() => {
    setLastOrganizeNotice(null);
  }, []);

  const addOrganizingId = useCallback((postId: string) => {
    if (!mountedRef.current) return;
    setOrganizingPostIds((prev) => {
      if (prev.has(postId)) return prev;
      const next = new Set(prev);
      next.add(postId);
      return next;
    });
  }, []);

  const removeOrganizingId = useCallback((postId: string) => {
    if (!mountedRef.current) return;
    setOrganizingPostIds((prev) => {
      if (!prev.has(postId)) return prev;
      const next = new Set(prev);
      next.delete(postId);
      return next;
    });
  }, []);

  const organizePostInBackground = useCallback(
    async (
      postId: string,
      options?: { replaceExistingCreated?: boolean; useWebSearch?: boolean }
    ): Promise<OrganizeTimelinePostOutcome> => {
      const activeRepo = repoRef.current;
      if (!activeRepo) {
        return {
          ok: false,
          postId,
          reason: 'not_found',
          message: '数据库尚未就绪',
        };
      }

      if (isTimelinePostOrganizing(postId)) {
        return {
          ok: false,
          postId,
          reason: 'already_running',
          message: '该日常记录正在整理中',
        };
      }

      addOrganizingId(postId);
      try {
        const outcome = await organizeTimelinePost(activeRepo, postId, {
          replaceExistingCreated: options?.replaceExistingCreated,
          useWebSearch: options?.useWebSearch,
        });

        if (mountedRef.current) {
          if (outcome.ok) {
            const movedSuffix = outcome.movedToDate
              ? ` · 已归档至 ${formatMovedDateShort(outcome.movedToDate)}`
              : '';
            setLastOrganizeNotice({
              id: createId('ntc'),
              postId,
              text: `${outcome.assistantNote}${movedSuffix}`,
              snapshotId: outcome.snapshotId,
              movedToDate: outcome.movedToDate,
              tone: 'success',
            });
          } else if (outcome.reason === 'no_api_key') {
            setLastOrganizeNotice({
              id: createId('ntc'),
              postId,
              text: outcome.message || '未配置 API Key，已保留为待整理',
              snapshotId: null,
              tone: 'info',
            });
          } else if (outcome.reason === 'error') {
            setLastOrganizeNotice({
              id: createId('ntc'),
              postId,
              text: outcome.message ? `整理失败：${outcome.message}` : 'AI 整理失败，请稍后重试',
              snapshotId: null,
              tone: 'error',
            });
          }
        }

        return outcome;
      } finally {
        if (!isTimelinePostOrganizing(postId)) {
          removeOrganizingId(postId);
        }
      }
    },
    [addOrganizingId, removeOrganizingId]
  );

  const organizeAllPendingInBackground = useCallback(
    async (options?: {
      useWebSearch?: boolean;
    }): Promise<OrganizePendingTimelinePostsResult> => {
      const activeRepo = repoRef.current;
      if (!activeRepo || batchRunningRef.current) {
        return {
          total: 0,
          succeeded: 0,
          failed: 0,
          skipped: 0,
          aborted: false,
          outcomes: [],
        };
      }

      batchRunningRef.current = true;
      if (mountedRef.current) {
        const pending = activeRepo.listTimelinePosts({ status: 'pending' });
        const failed = activeRepo.listTimelinePosts({ status: 'failed' });
        const initialTotal = new Set(
          [...pending, ...failed]
            .filter((p) => p.source !== 'topic_sync')
            .map((p) => p.id)
            .filter((id) => !isTimelinePostOrganizing(id))
        ).size;
        setBatchOrganizing(true);
        setBatchProgress(initialTotal > 0 ? { done: 0, total: initialTotal } : null);
      }

      try {
        const result = await organizePendingTimelinePosts(activeRepo, {
          useWebSearch: options?.useWebSearch,
          onPostStart: (postId) => {
            addOrganizingId(postId);
          },
          onPostFinish: (postId) => {
            if (!isTimelinePostOrganizing(postId)) {
              removeOrganizingId(postId);
            }
          },
          onProgress: (done, total) => {
            if (mountedRef.current) {
              setBatchProgress({ done, total });
            }
          },
        });

        if (mountedRef.current) {
          const noKeyOutcome = result.outcomes.find(
            (o) => !o.ok && o.reason === 'no_api_key'
          );
          const successOutcomes = result.outcomes.filter(
            (o): o is Extract<OrganizeTimelinePostOutcome, { ok: true }> => o.ok
          );

          if (noKeyOutcome) {
            setLastOrganizeNotice({
              id: createId('ntc'),
              postId: noKeyOutcome.postId,
              text: '请先在「设置」填写 DeepSeek API Key 后再一键整理',
              snapshotId: null,
              tone: 'info',
            });
          } else if (result.total === 0) {
            setLastOrganizeNotice({
              id: createId('ntc'),
              postId: '',
              text: '当前没有待整理的日常记录',
              snapshotId: null,
              tone: 'info',
            });
          } else if (result.failed === 0 && result.succeeded > 0) {
            const lastSuccess = successOutcomes[successOutcomes.length - 1];
            const singleMovedToDate =
              result.succeeded === 1 ? (lastSuccess?.movedToDate ?? null) : null;
            const singleMovedSuffix = singleMovedToDate
              ? ` · 已归档至 ${formatMovedDateShort(singleMovedToDate)}`
              : '';
            setLastOrganizeNotice({
              id: createId('ntc'),
              postId: lastSuccess?.postId ?? '',
              text:
                result.succeeded === 1 && lastSuccess
                  ? `${lastSuccess.assistantNote}${singleMovedSuffix}`
                  : `已完成 ${result.succeeded} 条日常记录整理`,
              snapshotId: result.succeeded === 1 ? (lastSuccess?.snapshotId ?? null) : null,
              movedToDate: singleMovedToDate,
              tone: 'success',
            });
          } else if (result.succeeded > 0 && result.failed > 0) {
            const lastSuccess = successOutcomes[successOutcomes.length - 1];
            setLastOrganizeNotice({
              id: createId('ntc'),
              postId: lastSuccess?.postId ?? '',
              text: `已整理 ${result.succeeded} 条，另有 ${result.failed} 条整理失败`,
              snapshotId: null,
              tone: 'info',
            });
          } else if (result.failed > 0) {
            const firstErr = result.outcomes.find((o) => !o.ok && o.reason === 'error');
            setLastOrganizeNotice({
              id: createId('ntc'),
              postId: firstErr?.postId ?? '',
              text: `${result.failed} 条日常记录整理失败，请稍后重试`,
              snapshotId: null,
              tone: 'error',
            });
          }
        }

        return result;
      } finally {
        batchRunningRef.current = false;
        if (mountedRef.current) {
          setBatchOrganizing(false);
          setBatchProgress(null);
        }
      }
    },
    [addOrganizingId, removeOrganizingId]
  );

  useEffect(() => {
    let unsub: (() => void) | undefined;
    let unsubWidgets: (() => void) | undefined;
    let unsubPersist: (() => void) | undefined;
    (async () => {
      try {
        const driver = await getPlatformSqlDriver();
        if (driver.subscribePersistError) {
          unsubPersist = driver.subscribePersistError((msg) => {
            setPersistWarning(msg);
          });
        }
        const instance = new OmniRepository(driver);
        instance.seedIfEmpty();
        setLibraries(instance.listLibraries());
        unsub = instance.subscribe(() => {
          setLibraries(instance.listLibraries());
          setRevision((r) => r + 1);
        });
        unsubWidgets = instance.subscribeWidgets(() => {
          setWidgetRevision((r) => r + 1);
        });
        repoRef.current = instance;
        setRepo(instance);
        await refreshApiKeyState();
        setReady(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      unsub?.();
      unsubWidgets?.();
      unsubPersist?.();
    };
  }, [refreshApiKeyState]);

  const openOmniCapture = useCallback(
    (
      targetSlug?: string,
      initialAction: OmniLaunchAction = 'text',
      scene: AssistantScene = 'stats'
    ) => {
      setModalState({
        omniModalVisible: true,
        omniScene: scene,
        omniTargetSlug: targetSlug,
        omniInitialAction: initialAction,
      });
    },
    []
  );

  const closeOmniCapture = useCallback(() => {
    setModalState((prev) => ({
      ...prev,
      omniModalVisible: false,
      omniInitialAction: 'text',
    }));
  }, []);

  const repoValue = useMemo<RepositoryContextValue>(
    () => ({
      ready,
      error,
      persistWarning,
      dismissPersistWarning,
      repo,
      libraries,
      revision,
      hasApiKey,
      refreshApiKeyState,
    }),
    [
      ready,
      error,
      persistWarning,
      dismissPersistWarning,
      repo,
      libraries,
      revision,
      hasApiKey,
      refreshApiKeyState,
    ]
  );

  const timelineOrganizerValue = useMemo<TimelineOrganizerContextValue>(
    () => ({
      organizingPostIds,
      batchOrganizing,
      batchProgress,
      lastOrganizeNotice,
      dismissOrganizeNotice,
      organizePostInBackground,
      organizeAllPendingInBackground,
    }),
    [
      organizingPostIds,
      batchOrganizing,
      batchProgress,
      lastOrganizeNotice,
      dismissOrganizeNotice,
      organizePostInBackground,
      organizeAllPendingInBackground,
    ]
  );

  const modalActions = useMemo<OmniModalActionsValue>(
    () => ({
      openOmniCapture,
      closeOmniCapture,
    }),
    [openOmniCapture, closeOmniCapture]
  );

  return (
    <RepositoryContext.Provider value={repoValue}>
      <WidgetRevisionContext.Provider value={widgetRevision}>
        <TimelineOrganizerContext.Provider value={timelineOrganizerValue}>
          <OmniModalActionsContext.Provider value={modalActions}>
            <OmniModalStateContext.Provider value={modalState}>
              {children}
            </OmniModalStateContext.Provider>
          </OmniModalActionsContext.Provider>
        </TimelineOrganizerContext.Provider>
      </WidgetRevisionContext.Provider>
    </RepositoryContext.Provider>
  );
}

export function useRepository(): RepositoryContextValue {
  return useContext(RepositoryContext);
}

export function useWidgetRevision(): number {
  return useContext(WidgetRevisionContext);
}

export function useTimelineOrganizer(): TimelineOrganizerContextValue {
  return useContext(TimelineOrganizerContext);
}

export function useOmniModalState(): OmniModalStateValue {
  return useContext(OmniModalStateContext);
}

export function useOmniModalActions(): OmniModalActionsValue {
  return useContext(OmniModalActionsContext);
}

/**
 * 在指定版本号（revision / widgetRevision）下读取可变 OmniRepository：
 * OmniRepository 实例引用在会话期内保持稳定，React Compiler 会基于实际参与函数调用的响应式值生成缓存条件；
 * 将 revision 作为实参传入可确保底层 SQLite 写入递增版本号后，编译器缓存必定同步失效重算。
 */
export function readAtRevision<T>(
  repo: OmniRepository | null,
  revision: number,
  reader: (activeRepo: OmniRepository) => T,
  fallback: T
): T {
  if (!repo || revision < 0) {
    return fallback;
  }
  return reader(repo);
}

