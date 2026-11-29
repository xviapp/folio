import type { ArchitectPlan } from '@/ai/schemas';
import { buildLocalTimelineNarrative, extractEntryImages } from '@/engine/timeline-narrative';
import type { DashboardWidget, LibraryBlueprint } from '@/schema/view-dsl';
import { initCoreSchema } from './migrations';
import type {
  AiSnapshotItem,
  ApplyTimelineOrganizationInput,
  ApplyTimelineOrganizationResult,
  ArchitectLibraryDiff,
  BacklinkGroupSection,
  BuiltInExtensionTemplate,
  ChildLibrarySection,
  CreateTimelinePostInput,
  DetachedSourceRecord,
  EntrySearchHit,
  FullBackupBundle,
  HydratedEntry,
  LibraryCatalogItem,
  LibraryPreferencesPatch,
  LibraryRecord,
  LibraryRelationRecord,
  LibraryViewInput,
  ListTimelinePostsOptions,
  ReminderRuleInput,
  ReminderRuleRecord,
  ReminderRuntimeState,
  SavedDashboardWidget,
  SnapshotUndoImpact,
  TimelinePostRecord,
  TimelineSummaryStats,
  UpdateTimelinePostPatch,
} from './models';
import { buildDefaultSeedBundle, BUILT_IN_EXTENSION_TEMPLATES } from './seed-templates';
import { exportBackupBundleFromDriver, importBackupBundleInternal } from './stores/backup';
import { EntriesStore, getRelationFieldsSignature } from './stores/entries-store';
import { LibrariesStore } from './stores/libraries-store';
import {
  type ListReminderRulesOptions,
  RemindersStore,
} from './stores/reminders-store';
import { SnapshotsStore } from './stores/snapshots-store';
import { TimelineStore } from './stores/timeline-store';
import { WidgetsStore } from './stores/widgets-store';
import { sqlReferencesLibraryView, type SyncSqlDriver } from './types';
import { dropLibrarySqlView } from './view-compiler';

export { BUILT_IN_EXTENSION_TEMPLATES } from './seed-templates';

// 保持类型再导出以便调用方统一从仓储导入
export type {
  AiSnapshotItem,
  ApplyTimelineOrganizationInput,
  ApplyTimelineOrganizationResult,
  ArchitectFieldTypeChange,
  ArchitectLibraryDiff,
  BacklinkGroupSection,
  BuiltInExtensionTemplate,
  ChildLibrarySection,
  CreateTimelinePostInput,
  EntrySearchHit,
  FullBackupBundle,
  HydratedEntry,
  HydratedTimelineLink,
  LibraryCatalogItem,
  LibraryPreferencesPatch,
  LibraryRecord,
  LibraryRelationRecord,
  LibraryViewInput,
  LibraryViewRecord,
  LinkedEntryRef,
  ListTimelinePostsOptions,
  SavedDashboardWidget,
  SnapshotUndoImpact,
  TimelineLinkRole,
  TimelinePostRecord,
  TimelinePostSource,
  TimelinePostStatus,
  TimelineSummaryStats,
  UpdateTimelinePostPatch,
} from './models';

type ChangeListener = () => void;
export type RepositoryChangeScope = 'data' | 'widgets' | 'all';

/**
 * 本地单机数据库仓储门面（Facade）：
 * 统一协调事务边界、变更订阅通知与底层领域 Store（库/视图、条目/水合、日常时间线、统计图表、快照撤销与离线备份）。
 */
export class OmniRepository {
  private driver: SyncSqlDriver;
  private listeners = new Set<ChangeListener>();
  private widgetListeners = new Set<ChangeListener>();
  private librariesStore: LibrariesStore;
  private entriesStore: EntriesStore;
  private widgetsStore: WidgetsStore;
  private timelineStore: TimelineStore;
  private remindersStore: RemindersStore;
  private snapshotsStore: SnapshotsStore;

  constructor(driver: SyncSqlDriver) {
    this.driver = driver;
    this.librariesStore = new LibrariesStore(driver);
    this.entriesStore = new EntriesStore(driver, this.librariesStore);
    this.widgetsStore = new WidgetsStore(driver, this.librariesStore);
    this.timelineStore = new TimelineStore(driver, this.librariesStore);
    this.remindersStore = new RemindersStore(driver, this.librariesStore);
    this.snapshotsStore = new SnapshotsStore(
      driver,
      this.librariesStore,
      this.entriesStore,
      this.widgetsStore,
      this.timelineStore,
      this.remindersStore
    );

    const prevSchemaVersion = initCoreSchema(this.driver);
    this.driver.withTransactionSync(() => {
      if (prevSchemaVersion > 0 && prevSchemaVersion < 3) {
        const allBuiltInTemplates = [
          ...buildDefaultSeedBundle().libraries,
          ...BUILT_IN_EXTENSION_TEMPLATES.flatMap((pack) => pack.libraries),
        ];
        this.librariesStore.backfillTemplateAiMetadata(allBuiltInTemplates);
      }
      this.librariesStore.ensureViewsCompiled();
    });
  }

  /**
   * 订阅核心数据变更（分类结构、视图、条目、日常时间线、快照恢复等）；纯图表置顶/排序不会触发此订阅。
   */
  subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 订阅统计图表变更（新增、总览置顶、排序、删除以及全量恢复/删库等会影响图表列表的操作）。
   */
  subscribeWidgets(listener: ChangeListener): () => void {
    this.widgetListeners.add(listener);
    return () => {
      this.widgetListeners.delete(listener);
    };
  }

  private runWriteTransaction<T>(fn: () => T): T {
    try {
      return this.driver.withTransactionSync(fn);
    } catch (err) {
      // 事务回滚时必须清空事务内可能已重建的库缓存（例如批量写入中前序草稿写入后读取了未提交的 entry_count）
      this.librariesStore.invalidateCache();
      throw err;
    }
  }

  private notify(scope: RepositoryChangeScope = 'all'): void {
    if (scope === 'data' || scope === 'all') {
      this.librariesStore.invalidateCache();
      for (const fn of this.listeners) {
        fn();
      }
    }
    if (scope === 'widgets' || scope === 'all') {
      for (const fn of this.widgetListeners) {
        fn();
      }
    }
  }

  seedIfEmpty(): void {
    const existing = this.driver.getFirstSync<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM libraries'
    );
    if (existing && existing.cnt > 0) {
      return;
    }

    const seed = buildDefaultSeedBundle();
    this.runWriteTransaction(() => {
      const refToEntryId = new Map<string, string>();

      for (let idx = 0; idx < seed.libraries.length; idx++) {
        this.librariesStore.upsertLibraryInternal(seed.libraries[idx], {
          sortOrder: idx,
          skipRelationSync: true,
        });
      }
      this.librariesStore.syncAllLibraryRelations();

      // 先插入被引用库，再插入引用库，按顺序解析 @ref:xxx（直接走 entriesStore，避免产生重复 topic_sync 动态）
      for (const lib of seed.libraries) {
        const items = seed.entriesBySlug[lib.slug] ?? [];
        items.forEach((item, idx) => {
          const resolvedData: Record<string, unknown> = { ...item.data };
          for (const [k, v] of Object.entries(resolvedData)) {
            if (Array.isArray(v)) {
              resolvedData[k] = v
                .map((token) =>
                  typeof token === 'string' && token.startsWith('@ref:')
                    ? (refToEntryId.get(token.slice(5)) ?? '')
                    : String(token)
                )
                .filter(Boolean);
            }
          }
          const createdId = this.entriesStore.createEntryInternal(
            lib.slug,
            resolvedData,
            Date.now() - (items.length - idx) * 60_000
          );
          if (item.tempRef) {
            refToEntryId.set(item.tempRef, createdId);
          }
        });
      }

      // 填充开箱即用的日常时间线示例动态并关联对应条目
      for (const postSeed of seed.timelinePosts) {
        const postId = this.timelineStore.createTimelinePostInternal(
          {
            rawInput: postSeed.rawInput,
            narrative: postSeed.narrative,
            images: postSeed.images,
            occurredDate: postSeed.occurredDate,
            occurredAt: postSeed.occurredAt,
            status: postSeed.status ?? 'organized',
            source: postSeed.source ?? 'timeline',
          },
          { createdAt: postSeed.occurredAt, updatedAt: postSeed.occurredAt }
        );
        postSeed.links.forEach((linkSeed, linkIdx) => {
          const targetEntryId = refToEntryId.get(linkSeed.entryTempRef);
          if (targetEntryId) {
            this.timelineStore.linkEntryToTimelinePostInternal(
              postId,
              targetEntryId,
              linkSeed.linkRole,
              linkIdx
            );
          }
        });
      }

      seed.widgets.forEach((w, idx) => {
        this.widgetsStore.saveDashboardWidgetInternal(w, null, idx);
      });
    });

    this.notify();
  }

  // ==================== 分类、扩展模板、视图与表间关系 ====================

  listLibraries(): LibraryRecord[] {
    return this.librariesStore.listLibraries();
  }

  getLibraryBySlug(slug: string): LibraryRecord | null {
    return this.librariesStore.getLibraryBySlug(slug);
  }

  listLibraryRelations(librarySlug?: string): LibraryRelationRecord[] {
    return this.librariesStore.listLibraryRelations(librarySlug);
  }

  listChildLibraries(
    parentSlug: string,
    options?: { enabledOnly?: boolean }
  ): LibraryRecord[] {
    return this.librariesStore.listChildLibraries(parentSlug, options);
  }

  /**
   * 返回尚未全部安装到本地数据库的内置扩展模板包列表
   */
  listAvailableExtensionTemplates(): BuiltInExtensionTemplate[] {
    const installedSlugs = new Set(this.librariesStore.listLibraries().map((l) => l.slug));
    return BUILT_IN_EXTENSION_TEMPLATES.filter((pack) =>
      pack.libraries.some((bp) => !installedSlugs.has(bp.slug))
    );
  }

  /**
   * 按模板包 key 原子安装缺失的内置扩展分类（默认启用并开启自动同步时间线），返回新安装的 slug 列表
   */
  installExtensionTemplate(templateKey: string): string[] {
    const pack = BUILT_IN_EXTENSION_TEMPLATES.find((t) => t.key === templateKey);
    if (!pack) {
      throw new Error(`未找到扩展分类模板: ${templateKey}`);
    }
    const installedSlugs: string[] = [];
    this.runWriteTransaction(() => {
      for (const bp of pack.libraries) {
        if (this.librariesStore.getLibraryBySlug(bp.slug)) {
          continue;
        }
        this.librariesStore.upsertLibraryInternal(
          {
            ...bp,
            isEnabled: true,
            autoSyncTimeline: true,
          },
          { skipRelationSync: true }
        );
        installedSlugs.push(bp.slug);
      }
      if (installedSlugs.length > 0) {
        this.librariesStore.syncAllLibraryRelations();
        this.librariesStore.invalidateCache();
      }
    });
    if (installedSlugs.length > 0) {
      this.notify('data');
    }
    return installedSlugs;
  }

  setLibraryPreferences(slug: string, prefs: LibraryPreferencesPatch): void {
    this.runWriteTransaction(() => {
      this.librariesStore.setLibraryPreferencesInternal(slug, prefs);
    });
    this.notify('data');
  }

  /**
   * 原子创建或更新分类结构；支持在同一事务内同步写入显式 viewInputs，并在 relation 字段发生演进时自动补建 entry_relations 索引
   */
  upsertLibrary(bp: LibraryBlueprint, viewInputs?: LibraryViewInput[]): string {
    const id = this.runWriteTransaction(() => {
      const prevLib = this.librariesStore.getLibraryBySlug(bp.slug);
      const prevRelSig = prevLib ? getRelationFieldsSignature(prevLib.fields) : null;
      const libId = this.librariesStore.upsertLibraryInternal(bp, { viewInputs });
      const nextLib = this.librariesStore.getLibraryById(libId);
      const nextRelSig = nextLib ? getRelationFieldsSignature(nextLib.fields) : null;
      if (prevLib && prevRelSig !== nextRelSig) {
        this.entriesStore.syncLibraryEntryRelationsInternal(libId);
      }
      return libId;
    });
    this.notify('data');
    return id;
  }

  deleteLibrary(slug: string): void {
    const rawLib = this.driver.getFirstSync<Record<string, unknown>>(
      'SELECT * FROM libraries WHERE slug = ?',
      [slug]
    );

    if (rawLib) {
      const libName = String(rawLib.name ?? slug);
      const blockingDeps: string[] = [];
      for (const otherLib of this.librariesStore.listLibraries()) {
        if (otherLib.slug === slug) continue;
        for (const f of otherLib.fields) {
          if (
            f.type === 'relation' &&
            f.required &&
            f.relationConfig?.targetLibrarySlug === slug
          ) {
            blockingDeps.push(`「${otherLib.name}」的「${f.label}」`);
          }
        }
      }
      if (blockingDeps.length > 0) {
        throw new Error(
          `无法删除「${libName}」：${blockingDeps.join('、')}将其设为必填关联字段，请先修改或取消必填后再删除`
        );
      }
    }

    this.runWriteTransaction(() => {
      let snapshotData: {
        libName: string;
        rawLib: Record<string, unknown>;
        libViews: Array<Record<string, unknown>>;
        libEntries: Array<Record<string, unknown>>;
        matchedWidgets: Array<Record<string, unknown>>;
        libReminderRules: Array<Record<string, unknown>>;
        detachedChildLibraries: Array<{
          id: string;
          parent_slug: string | null;
          show_on_home: number;
        }>;
        detachedSources: DetachedSourceRecord[];
        detachedTimelineLinks: Array<Record<string, unknown>>;
      } | null = null;

      if (rawLib) {
        const libId = String(rawLib.id);
        const libName = String(rawLib.name ?? slug);
        const libViews = this.driver.getAllSync<Record<string, unknown>>(
          'SELECT * FROM library_views WHERE library_id = ? ORDER BY sort_order ASC',
          [libId]
        );
        const libEntries = this.driver.getAllSync<Record<string, unknown>>(
          'SELECT * FROM entries WHERE library_id = ? ORDER BY created_at ASC',
          [libId]
        );
        const libReminderRules = this.driver.getAllSync<Record<string, unknown>>(
          'SELECT * FROM reminder_rules WHERE library_id = ? ORDER BY sort_order ASC',
          [libId]
        );
        const detachedTimelineLinks = this.driver.getAllSync<Record<string, unknown>>(
          `SELECT tel.*
           FROM timeline_entry_links tel
           JOIN entries e ON e.id = tel.entry_id
           WHERE e.library_id = ?
           ORDER BY tel.post_id ASC, tel.sort_order ASC`,
          [libId]
        );
        const detachedChildLibraries = this.driver.getAllSync<{
          id: string;
          parent_slug: string | null;
          show_on_home: number;
        }>('SELECT id, parent_slug, show_on_home FROM libraries WHERE parent_slug = ?', [slug]);

        const allRawWidgets = this.driver.getAllSync<Record<string, unknown>>(
          'SELECT * FROM dashboard_widgets'
        );
        const matchedWidgets = allRawWidgets.filter(
          (w) =>
            w.library_slug === slug ||
            sqlReferencesLibraryView(String(w.readonly_sql ?? ''), slug)
        );

        const detachedSources = this.entriesStore.detachReferencesToLibraryInternal(slug);

        for (const w of matchedWidgets) {
          this.driver.runSync('DELETE FROM dashboard_widgets WHERE id = ?', [String(w.id)]);
        }

        if (detachedChildLibraries.length > 0) {
          this.driver.runSync(
            'UPDATE libraries SET parent_slug = NULL, show_on_home = 1 WHERE parent_slug = ?',
            [slug]
          );
        }

        snapshotData = {
          libName,
          rawLib,
          libViews,
          libEntries,
          matchedWidgets,
          libReminderRules,
          detachedChildLibraries,
          detachedSources,
          detachedTimelineLinks,
        };
      }

      dropLibrarySqlView(this.driver, slug);
      this.driver.runSync('DELETE FROM libraries WHERE slug = ?', [slug]);
      this.librariesStore.syncAllLibraryRelations();

      if (snapshotData) {
        const candidatePostIds = snapshotData.detachedTimelineLinks
          .map((l) => String(l.post_id ?? ''))
          .filter(Boolean);
        const deletedTopicSyncPosts =
          this.timelineStore.deleteOrphanedTopicSyncPostsInternal(candidatePostIds);

        this.snapshotsStore.saveSnapshotInternal(`删除分类「${snapshotData.libName}」`, {
          kind: 'library_deleted',
          library: snapshotData.rawLib,
          libraryViews: snapshotData.libViews,
          entries: snapshotData.libEntries,
          widgets: snapshotData.matchedWidgets,
          ...(snapshotData.libReminderRules.length > 0
            ? { reminderRules: snapshotData.libReminderRules }
            : {}),
          detachedChildLibraries: snapshotData.detachedChildLibraries,
          detachedSources: snapshotData.detachedSources,
          ...(snapshotData.detachedTimelineLinks.length > 0
            ? { detachedTimelineLinks: snapshotData.detachedTimelineLinks }
            : {}),
          ...(deletedTopicSyncPosts.length > 0 ? { deletedTopicSyncPosts } : {}),
        });
      }
    });
    this.notify();
  }

  // ==================== 日常时间线（Daily Timeline） ====================

  listTimelinePosts(options?: ListTimelinePostsOptions): TimelinePostRecord[] {
    return this.timelineStore.listTimelinePosts(options);
  }

  getTimelinePostById(postId: string): TimelinePostRecord | null {
    return this.timelineStore.getTimelinePostById(postId);
  }

  listTimelinePostsForEntry(entryId: string): TimelinePostRecord[] {
    return this.timelineStore.listTimelinePostsForEntry(entryId);
  }

  getTimelineSummaryStats(todayDate?: string): TimelineSummaryStats {
    return this.timelineStore.getTimelineSummaryStats(todayDate);
  }

  listTimelineDateCounts(monthPrefix?: string): Map<string, number> {
    return this.timelineStore.listTimelineDateCounts(monthPrefix);
  }

  createTimelinePost(input: CreateTimelinePostInput): string {
    const postId = this.runWriteTransaction(() =>
      this.timelineStore.createTimelinePostInternal(input)
    );
    this.notify('data');
    return postId;
  }

  updateTimelinePost(postId: string, patch: UpdateTimelinePostPatch): void {
    this.runWriteTransaction(() => {
      this.timelineStore.updateTimelinePostInternal(postId, patch);
    });
    this.notify('data');
  }

  unlinkEntryFromTimelinePost(postId: string, entryId: string): void {
    this.runWriteTransaction(() => {
      this.timelineStore.unlinkEntryFromTimelinePostInternal(postId, entryId);
    });
    this.notify('data');
  }

  /**
   * 原子将 AI 整理结果落盘到指定日常动态：
   * - 在单事务中提交 drafts（不触发重复 topic_sync 动态）；
   * - 新建条目链接为 created，新建条目的已有正向关联目标与显式 referencedEntryIds 链接为 referenced；
   * - 当 replaceExistingCreated 为 true 时，先解绑并清理该动态此前创建的 created 条目与链接（绝不删除 referenced 条目）；
   * - 写入可撤销的 timeline_organized 快照。
   */
  applyTimelineOrganization(
    postId: string,
    result: ApplyTimelineOrganizationInput
  ): ApplyTimelineOrganizationResult {
    let createdEntryIds: string[] = [];
    let snapshotId: string | null = null;

    this.runWriteTransaction(() => {
      const prevPost = this.driver.getFirstSync<Record<string, unknown>>(
        'SELECT * FROM timeline_posts WHERE id = ?',
        [postId]
      );
      if (!prevPost) {
        throw new Error('日常记录不存在');
      }

      const prevLinks = this.driver.getAllSync<Record<string, unknown>>(
        'SELECT * FROM timeline_entry_links WHERE post_id = ? ORDER BY sort_order ASC, created_at ASC',
        [postId]
      );

      const replacedEntries: Array<Record<string, unknown>> = [];
      let replacedDetachedSources: DetachedSourceRecord[] = [];
      const replacedOtherPostLinks: Array<Record<string, unknown>> = [];

      if (result.replaceExistingCreated) {
        const priorCreatedEntryIds = Array.from(
          new Set(
            prevLinks
              .filter((l) => l.link_role === 'created')
              .map((l) => String(l.entry_id ?? ''))
              .filter(Boolean)
          )
        );

        if (priorCreatedEntryIds.length > 0) {
          for (const eid of priorCreatedEntryIds) {
            const eRow = this.driver.getFirstSync<Record<string, unknown>>(
              'SELECT * FROM entries WHERE id = ?',
              [eid]
            );
            if (eRow) replacedEntries.push(eRow);

            const otherLinks = this.driver.getAllSync<Record<string, unknown>>(
              'SELECT * FROM timeline_entry_links WHERE entry_id = ? AND post_id != ? ORDER BY sort_order ASC',
              [eid, postId]
            );
            replacedOtherPostLinks.push(...otherLinks);
          }
          replacedDetachedSources =
            this.entriesStore.detachReferencesToEntriesInternal(priorCreatedEntryIds);
          for (const eid of priorCreatedEntryIds) {
            this.driver.runSync('DELETE FROM entries WHERE id = ?', [eid]);
          }
        }

        // 确保旧 created 链接彻底清理（保留原 referenced 链接）
        this.driver.runSync(
          "DELETE FROM timeline_entry_links WHERE post_id = ? AND link_role = 'created'",
          [postId]
        );
        this.librariesStore.invalidateCache();
      }

      // 批量写入新草稿（直接经由 entriesStore，绝不产生重复 topic_sync 动态）
      createdEntryIds =
        result.drafts.length > 0
          ? this.entriesStore.commitOmniDraftsInternal(result.drafts)
          : [];
      const createdIdSet = new Set(createdEntryIds);

      // 收集新建条目通过 relation 字段引用的已有目标条目 + 显式传入的 referencedEntryIds
      const relationTargetIds =
        this.entriesStore.collectForwardRelationTargetIdsInternal(createdEntryIds);
      const candidateReferencedIds = Array.from(
        new Set([...relationTargetIds, ...(result.referencedEntryIds ?? [])])
      ).filter((id) => Boolean(id) && !createdIdSet.has(id));

      const verifiedReferencedIds: string[] = [];
      for (const refId of candidateReferencedIds) {
        const exists = this.driver.getFirstSync<{ id: string }>(
          'SELECT id FROM entries WHERE id = ?',
          [refId]
        );
        if (exists) {
          verifiedReferencedIds.push(refId);
        }
      }

      // 更新动态正文、日期与已整理状态
      const nextOccurredDate =
        result.occurredDate && result.occurredDate.trim()
          ? result.occurredDate.trim()
          : String(prevPost.occurred_date);
      this.driver.runSync(
        `UPDATE timeline_posts
         SET occurred_date = ?, narrative = ?, status = 'organized', error_message = NULL, updated_at = ?
         WHERE id = ?`,
        [nextOccurredDate, result.narrative, Date.now(), postId]
      );

      // 写入新建（created）与引用（referenced）链接
      for (const createdId of createdEntryIds) {
        this.timelineStore.linkEntryToTimelinePostInternal(postId, createdId, 'created');
      }
      for (const refId of verifiedReferencedIds) {
        const existingLink = this.driver.getFirstSync<{ id: string }>(
          'SELECT id FROM timeline_entry_links WHERE post_id = ? AND entry_id = ?',
          [postId, refId]
        );
        if (!existingLink) {
          this.timelineStore.linkEntryToTimelinePostInternal(postId, refId, 'referenced');
        }
      }

      const summary = result.snapshotNote?.trim() || '整理日常记录';
      snapshotId = this.snapshotsStore.saveSnapshotInternal(summary, {
        kind: 'timeline_organized',
        postId,
        previousPost: prevPost,
        previousLinks: [...prevLinks, ...replacedOtherPostLinks],
        createdEntryIds: [...createdEntryIds],
        ...(replacedEntries.length > 0 ? { replacedEntries } : {}),
        ...(replacedDetachedSources.length > 0 ? { replacedDetachedSources } : {}),
      });
    });

    this.notify('data');
    return { createdEntryIds, snapshotId };
  }

  /**
   * 删除一条日常动态：
   * - 当 options.deleteCreatedEntries 为 true 时，仅同步删除 link_role = 'created' 的条目，绝不删除 'referenced' 条目；
   * - 记录可撤销的 timeline_post_deleted 快照。
   */
  deleteTimelinePost(
    postId: string,
    options?: { deleteCreatedEntries?: boolean }
  ): string | null {
    let snapshotId: string | null = null;

    this.runWriteTransaction(() => {
      const postRow = this.driver.getFirstSync<Record<string, unknown>>(
        'SELECT * FROM timeline_posts WHERE id = ?',
        [postId]
      );
      if (!postRow) return;

      const ownLinks = this.driver.getAllSync<Record<string, unknown>>(
        'SELECT * FROM timeline_entry_links WHERE post_id = ? ORDER BY sort_order ASC, created_at ASC',
        [postId]
      );

      const deletedEntries: Array<Record<string, unknown>> = [];
      let detachedSources: DetachedSourceRecord[] = [];
      const otherPostLinks: Array<Record<string, unknown>> = [];

      if (options?.deleteCreatedEntries) {
        const createdEntryIds = Array.from(
          new Set(
            ownLinks
              .filter((l) => l.link_role === 'created')
              .map((l) => String(l.entry_id ?? ''))
              .filter(Boolean)
          )
        );

        if (createdEntryIds.length > 0) {
          for (const eid of createdEntryIds) {
            const eRow = this.driver.getFirstSync<Record<string, unknown>>(
              'SELECT * FROM entries WHERE id = ?',
              [eid]
            );
            if (eRow) deletedEntries.push(eRow);

            const otherLinks = this.driver.getAllSync<Record<string, unknown>>(
              'SELECT * FROM timeline_entry_links WHERE entry_id = ? AND post_id != ? ORDER BY sort_order ASC',
              [eid, postId]
            );
            otherPostLinks.push(...otherLinks);
          }

          detachedSources = this.entriesStore.detachReferencesToEntriesInternal(createdEntryIds);
          for (const eid of createdEntryIds) {
            this.driver.runSync('DELETE FROM entries WHERE id = ?', [eid]);
          }
        }
      }

      this.driver.runSync('DELETE FROM timeline_posts WHERE id = ?', [postId]);

      const previewSource = String(postRow.narrative || postRow.raw_input || '').trim();
      const firstLine = previewSource.split(/\r?\n/).find((s) => s.trim())?.trim() ?? '';
      const preview = firstLine
        ? firstLine.length > 18
          ? `${firstLine.slice(0, 18)}…`
          : firstLine
        : '日常记录';

      const allSavedLinks = [...ownLinks, ...otherPostLinks];
      snapshotId = this.snapshotsStore.saveSnapshotInternal(`删除日常动态「${preview}」`, {
        kind: 'timeline_post_deleted',
        post: postRow,
        links: allSavedLinks,
        deletedEntries,
        ...(detachedSources.length > 0 ? { detachedSources } : {}),
      });
    });

    if (snapshotId) {
      this.notify('data');
    }
    return snapshotId;
  }

  // ==================== 条目、关联与搜索 ====================

  createEntry(
    librarySlug: string,
    inputData: Record<string, unknown>,
    options?: { skipTimelineSync?: boolean }
  ): string {
    const id = this.runWriteTransaction(() => {
      const entryId = this.entriesStore.createEntryInternal(librarySlug, inputData);

      if (!options?.skipTimelineSync) {
        const lib = this.librariesStore.getLibraryBySlug(librarySlug);
        if (lib && lib.isEnabled && lib.autoSyncTimeline) {
          const saved = this.entriesStore.getEntryDataAndLinkedTitlesInternal(entryId);
          if (saved) {
            const { narrative, occurredDate } = buildLocalTimelineNarrative(
              lib,
              saved.data,
              saved.linkedTitlesByField,
              saved.createdAt
            );
            const images = extractEntryImages(lib, saved.data);
            const postId = this.timelineStore.createTimelinePostInternal(
              {
                rawInput: '',
                narrative,
                images,
                occurredDate,
                occurredAt: saved.createdAt,
                status: 'organized',
                source: 'topic_sync',
              },
              { createdAt: saved.createdAt, updatedAt: saved.createdAt }
            );
            this.timelineStore.linkEntryToTimelinePostInternal(postId, entryId, 'referenced', 0);
          }
        }
      }

      return entryId;
    });
    this.notify('data');
    return id;
  }

  updateEntry(entryId: string, inputData: Record<string, unknown>): void {
    this.runWriteTransaction(() => {
      this.entriesStore.updateEntryInternal(entryId, inputData);

      const syncPostIds =
        this.timelineStore.listExclusiveTopicSyncPostIdsForEntryInternal(entryId);
      if (syncPostIds.length > 0) {
        const saved = this.entriesStore.getEntryDataAndLinkedTitlesInternal(entryId);
        const lib = saved ? this.librariesStore.getLibraryById(saved.libraryId) : null;
        if (saved && lib) {
          const { narrative, occurredDate } = buildLocalTimelineNarrative(
            lib,
            saved.data,
            saved.linkedTitlesByField,
            saved.createdAt
          );
          const images = extractEntryImages(lib, saved.data);
          for (const postId of syncPostIds) {
            this.timelineStore.updateTimelinePostInternal(postId, {
              narrative,
              occurredDate,
              images,
            });
          }
        }
      }
    });
    this.notify('data');
  }

  deleteEntry(entryId: string): string | null {
    let snapshotId: string | null = null;
    this.runWriteTransaction(() => {
      const deleted = this.entriesStore.deleteEntryWithDetachInternal(entryId);
      if (!deleted) return;
      const candidatePostIds = deleted.detachedTimelineLinks
        .map((l) => String(l.post_id ?? ''))
        .filter(Boolean);
      const deletedTopicSyncPosts =
        this.timelineStore.deleteOrphanedTopicSyncPostsInternal(candidatePostIds);
      const title = String(deleted.entryRow.title_summary ?? '记录');
      snapshotId = this.snapshotsStore.saveSnapshotInternal(`删除记录「${title}」`, {
        kind: 'entry_deleted',
        entry: deleted.entryRow,
        detachedSources: deleted.detachedSources,
        ...(deleted.detachedTimelineLinks.length > 0
          ? { detachedTimelineLinks: deleted.detachedTimelineLinks }
          : {}),
        ...(deletedTopicSyncPosts.length > 0 ? { deletedTopicSyncPosts } : {}),
      });
    });
    this.notify('data');
    return snapshotId;
  }

  getEntrySummaryMap(entryIds: string[]): Map<string, { title: string; librarySlug: string }> {
    return this.entriesStore.getEntrySummaryMap(entryIds);
  }

  searchEntrySummaries(
    query: string,
    limit = 30,
    options?: { enabledOnly?: boolean }
  ): EntrySearchHit[] {
    return this.entriesStore.searchEntrySummaries(query, limit, options);
  }

  listRecentEntrySummaries(
    limit = 6,
    options?: { enabledOnly?: boolean }
  ): EntrySearchHit[] {
    return this.entriesStore.listRecentEntrySummaries(limit, options);
  }

  listLatestEntryByLibrary(): Map<string, { title: string; updatedAt: number }> {
    return this.entriesStore.listLatestEntryByLibrary();
  }

  listHydratedEntries(librarySlug: string, searchQuery?: string): HydratedEntry[] {
    return this.entriesStore.listHydratedEntries(librarySlug, searchQuery);
  }

  getHydratedEntryById(entryId: string): { entry: HydratedEntry; library: LibraryRecord } | null {
    return this.entriesStore.getHydratedEntryById(entryId);
  }

  listChildSectionsForEntry(
    entryId: string,
    parentLibrarySlug: string,
    options?: { enabledOnly?: boolean }
  ): ChildLibrarySection[] {
    return this.entriesStore.listChildSectionsForEntry(entryId, parentLibrarySlug, options);
  }

  listBacklinkGroupsForEntry(
    entryId: string,
    excludeLibrarySlugs?: Set<string>,
    options?: { enabledOnly?: boolean }
  ): BacklinkGroupSection[] {
    return this.entriesStore.listBacklinkGroupsForEntry(entryId, excludeLibrarySlugs, options);
  }

  listRelationCandidates(
    targetLibrarySlug: string,
    searchQuery?: string,
    limit = 200
  ): Array<{ id: string; title: string }> {
    return this.entriesStore.listRelationCandidates(targetLibrarySlug, searchQuery, limit);
  }

  collectReferencedImagePaths(): Set<string> {
    const refs = this.entriesStore.collectReferencedImagePaths();
    for (const p of this.timelineStore.collectReferencedImagePaths()) {
      refs.add(p);
    }
    return refs;
  }

  // ==================== 统计看板组件与只读查询 ====================

  listAllDashboardWidgets(options?: { enabledOnly?: boolean }): SavedDashboardWidget[] {
    return this.widgetsStore.listAllDashboardWidgets(options);
  }

  listWidgetsForLibrary(slug: string): SavedDashboardWidget[] {
    return this.widgetsStore.listWidgetsForLibrary(slug);
  }

  saveDashboardWidget(w: DashboardWidget, librarySlug: string | null = null): void {
    this.driver.queryReadOnlySync(w.readonlySql);
    let viewsChanged = false;
    this.runWriteTransaction(() => {
      const saved = this.widgetsStore.saveDashboardWidgetInternal(w, librarySlug);
      viewsChanged = saved.viewsChanged;
    });
    this.notify(viewsChanged ? 'all' : 'widgets');
  }

  setWidgetPinnedOverview(widgetId: string, pinned: boolean): void {
    this.widgetsStore.setWidgetPinnedOverviewInternal(widgetId, pinned);
    this.notify('widgets');
  }

  moveDashboardWidget(widgetId: string, direction: 'up' | 'down', scopeIds: string[]): void {
    if (this.widgetsStore.moveDashboardWidgetInternal(widgetId, direction, scopeIds)) {
      this.notify('widgets');
    }
  }

  deleteDashboardWidget(widgetId: string): void {
    this.widgetsStore.deleteDashboardWidgetInternal(widgetId);
    this.notify('widgets');
  }

  executeReadOnlyQuery(sql: string): Array<Record<string, unknown>> {
    return this.driver.queryReadOnlySync(sql);
  }

  // ==================== 定期提醒与激励规则（Reminders） ====================

  listReminderRules(options?: ListReminderRulesOptions): ReminderRuleRecord[] {
    return this.remindersStore.listReminderRules(options);
  }

  getReminderRuleById(id: string): ReminderRuleRecord | null {
    return this.remindersStore.getReminderRuleById(id);
  }

  upsertReminderRule(input: ReminderRuleInput): string {
    const id = this.runWriteTransaction(() =>
      this.remindersStore.upsertReminderRuleInternal(input)
    );
    this.notify('data');
    return id;
  }

  setReminderRuleEnabled(id: string, isEnabled: boolean): void {
    this.runWriteTransaction(() => {
      this.remindersStore.setReminderRuleEnabledInternal(id, isEnabled);
    });
    this.notify('data');
  }

  patchReminderRuntimeState(
    id: string,
    patch: Partial<ReminderRuntimeState>,
    options?: { silent?: boolean }
  ): ReminderRuleRecord | null {
    const updated = this.runWriteTransaction(() =>
      this.remindersStore.patchReminderRuntimeStateInternal(id, patch)
    );
    if (updated && !options?.silent) {
      this.notify('data');
    }
    return updated;
  }

  deleteReminderRule(id: string): ReminderRuleRecord | null {
    const removed = this.runWriteTransaction(() =>
      this.remindersStore.deleteReminderRuleInternal(id)
    );
    if (removed) {
      this.notify('data');
    }
    return removed;
  }

  /**
   * 生成持久化 SQLite 写入游标，用于 AI 提醒规则缓存失效判定（跨进程重启稳定）
   */
  computeReminderDataCursor(libraryId: string | null): string {
    if (libraryId) {
      const row = this.driver.getFirstSync<{ entry_sig: string; post_sig: string }>(
        `SELECT
           (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), 0) FROM entries WHERE library_id = ?) AS entry_sig,
           (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), 0) FROM timeline_posts) AS post_sig`,
        [libraryId]
      );
      return `${row?.entry_sig ?? '0:0'}|${row?.post_sig ?? '0:0'}`;
    }

    const row = this.driver.getFirstSync<{ entry_sig: string; post_sig: string }>(
      `SELECT
         (SELECT COUNT(*) || ':' || COALESCE(MAX(e.updated_at), 0)
          FROM entries e JOIN libraries l ON l.id = e.library_id WHERE l.is_enabled = 1) AS entry_sig,
         (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), 0) FROM timeline_posts) AS post_sig`
    );
    return `${row?.entry_sig ?? '0:0'}|${row?.post_sig ?? '0:0'}`;
  }

  // ==================== Architect 演进、增量撤销与全量备份 ====================

  analyzeArchitectPlanDiff(plan: ArchitectPlan): ArchitectLibraryDiff[] {
    return this.snapshotsStore.analyzeArchitectPlanDiff(plan);
  }

  applyArchitectPlan(
    plan: ArchitectPlan,
    options?: { allowDestructiveFieldChanges?: boolean }
  ): string {
    try {
      const snapshotId = this.snapshotsStore.applyArchitectPlanInternal(plan, options);
      this.notify();
      return snapshotId;
    } catch (err) {
      this.librariesStore.invalidateCache();
      throw err;
    }
  }

  listSnapshots(): AiSnapshotItem[] {
    return this.snapshotsStore.listSnapshots();
  }

  describeSnapshotUndoImpact(snapshotId: string): SnapshotUndoImpact {
    return this.snapshotsStore.describeSnapshotUndoImpact(snapshotId);
  }

  undoSnapshot(snapshotId: string): void {
    this.runWriteTransaction(() => {
      this.snapshotsStore.undoSnapshotInternal(snapshotId);
    });
    this.notify();
  }

  exportBackupBundle(): FullBackupBundle {
    return exportBackupBundleFromDriver(this.driver);
  }

  importBackupBundle(bundle: FullBackupBundle, shouldNotify = true): void {
    this.runWriteTransaction(() => {
      importBackupBundleInternal(
        this.driver,
        this.librariesStore,
        this.entriesStore,
        this.widgetsStore,
        this.timelineStore,
        this.remindersStore,
        bundle
      );
    });

    if (shouldNotify) {
      this.notify();
    } else {
      this.librariesStore.invalidateCache();
    }
  }

  /**
   * 导出结构化库目录（纯数据，不含 Prompt 拼接，供 AI 层按需组装上下文）
   */
  getLibraryCatalogItems(
    includeEntryCandidates = false,
    options?: { enabledOnly?: boolean }
  ): LibraryCatalogItem[] {
    const allLibs = this.listLibraries();
    const libs = options?.enabledOnly ? allLibs.filter((l) => l.isEnabled) : allLibs;
    return libs.map((l) => {
      const recentEntries = includeEntryCandidates
        ? this.driver
            .getAllSync<{ id: string; title_summary: string }>(
              'SELECT id, title_summary FROM entries WHERE library_id = ? ORDER BY updated_at DESC LIMIT 30',
              [l.id]
            )
            .map((r) => ({ id: r.id, title: r.title_summary }))
        : undefined;

      return {
        id: l.id,
        slug: l.slug,
        name: l.name,
        description: l.description,
        aiPrompt: l.aiPrompt,
        icon: l.icon,
        parentLibrarySlug: l.parentLibrarySlug,
        isEnabled: l.isEnabled,
        autoOrganize: l.autoOrganize,
        fields: l.fields,
        recentEntries,
      };
    });
  }
}
