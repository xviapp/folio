import type { CommitDraftEntryItem } from '@/engine/capture-drafts';
import type { EvaluatedHighlight } from '@/engine/formula';
import type { FieldDef, FieldType } from '@/schema/field-defs';
import type {
  AccentTone,
  DashboardWidget,
  LibraryBlueprint,
  LibraryLayoutBundle,
  LibraryViewType,
  ReminderMetricType,
  ReminderMode,
  ReminderPeriod,
  ReminderScheduleType,
} from '@/schema/view-dsl';

export interface LibraryViewRecord {
  id: string;
  libraryId: string;
  name: string;
  viewType: LibraryViewType;
  config: Record<string, unknown>;
  sortOrder: number;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface LibraryViewInput {
  id?: string;
  name: string;
  viewType: LibraryViewType;
  config?: Record<string, unknown>;
}

export interface LibraryRelationRecord {
  id: string;
  sourceLibraryId: string;
  sourceLibrarySlug: string;
  sourceLibraryName: string;
  sourceLibraryIcon: string;
  targetLibraryId: string;
  targetLibrarySlug: string;
  targetLibraryName: string;
  targetLibraryIcon: string;
  fieldKey: string;
  relationKind: 'parent_child' | 'reference';
  allowMultiple: boolean;
  createdAt: number;
}

export interface LibraryRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  /** 专供 AI 识别归类、多模态提取与统计口径参考的表级规则说明 */
  aiPrompt: string;
  icon: string;
  color: AccentTone;
  parentLibrarySlug: string | null;
  showOnHome: boolean;
  isEnabled: boolean;
  autoSyncTimeline: boolean;
  /** 是否允许日常时间线自动归类向本表新建记录（false 时仅允许引用已有条目） */
  autoOrganize: boolean;
  fields: FieldDef[];
  /** 由独立 library_views 表驱动的按需视图列表（有序） */
  viewList: LibraryViewRecord[];
  /** 由 library_views 派生生成的视图配置汇总 */
  views: LibraryLayoutBundle;
  entryCount: number;
  updatedAt: number;
}

export interface BuiltInExtensionTemplate {
  key: string;
  name: string;
  description: string;
  icon: string;
  color: AccentTone;
  libraries: LibraryBlueprint[];
}

export interface LibraryPreferencesPatch {
  isEnabled?: boolean;
  autoSyncTimeline?: boolean;
  autoOrganize?: boolean;
}

export interface TimelineSummaryStats {
  totalCount: number;
  todayCount: number;
  pendingCount: number;
  failedCount: number;
}

export type TimelinePostStatus = 'pending' | 'processing' | 'organized' | 'failed';
export type TimelinePostSource = 'timeline' | 'topic_sync';
export type TimelineLinkRole = 'created' | 'referenced';

export interface HydratedTimelineLink {
  id: string;
  postId: string;
  entryId: string;
  linkRole: TimelineLinkRole;
  sortOrder: number;
  createdAt: number;
  entryTitle: string;
  libraryId: string;
  librarySlug: string;
  libraryName: string;
  libraryIcon: string;
  libraryColor: AccentTone;
  /** 紧凑实时摘要，如 "¥58" / "40分钟 · P148" / "开心" */
  keySummary: string;
}

export interface TimelinePostRecord {
  id: string;
  occurredDate: string;
  occurredAt: number;
  rawInput: string;
  narrative: string;
  images: string[];
  status: TimelinePostStatus;
  source: TimelinePostSource;
  errorMessage: string | null;
  links: HydratedTimelineLink[];
  createdAt: number;
  updatedAt: number;
}

export interface ListTimelinePostsOptions {
  occurredDate?: string;
  searchQuery?: string;
  status?: TimelinePostStatus;
  librarySlug?: string;
  limit?: number;
  offset?: number;
}

export interface CreateTimelinePostInput {
  rawInput: string;
  narrative?: string;
  images?: string[];
  occurredDate?: string;
  occurredAt?: number;
  status?: TimelinePostStatus;
  source?: TimelinePostSource;
}

export interface UpdateTimelinePostPatch {
  narrative?: string;
  rawInput?: string;
  occurredDate?: string;
  occurredAt?: number;
  images?: string[];
  status?: TimelinePostStatus;
  errorMessage?: string | null;
}

export interface ApplyTimelineOrganizationInput {
  narrative: string;
  occurredDate?: string;
  drafts: readonly CommitDraftEntryItem[];
  referencedEntryIds?: string[];
  replaceExistingCreated?: boolean;
  snapshotNote?: string;
}

export interface ApplyTimelineOrganizationResult {
  createdEntryIds: string[];
  snapshotId: string | null;
}

export interface ChildLibrarySection {
  childLibrary: LibraryRecord;
  relationFieldKey: string;
  entries: HydratedEntry[];
}

export interface BacklinkGroupSection {
  sourceLibrary: LibraryRecord;
  relationFieldKey: string;
  relationFieldLabel: string;
  entries: HydratedEntry[];
}

export interface LinkedEntryRef {
  id: string;
  title: string;
  libraryId: string;
  librarySlug: string;
  libraryName: string;
  libraryIcon: string;
  fieldKey: string;
}

export interface HydratedEntry {
  id: string;
  libraryId: string;
  librarySlug: string;
  titleSummary: string;
  rawData: Record<string, unknown>;
  /** 合并了 Rollup 聚合值与 Formula 计算值之后的完整字段字典 */
  computedData: Record<string, unknown>;
  /** 正向关联解析出的记录标签映射：fieldKey -> LinkedEntryRef[] */
  forwardLinks: Record<string, LinkedEntryRef[]>;
  /** 反向引用该记录的所有其它库条目（双向反链 Backlinks） */
  backlinks: LinkedEntryRef[];
  highlight: EvaluatedHighlight | null;
  createdAt: number;
  updatedAt: number;
}

export interface EntrySearchHit {
  id: string;
  title: string;
  libraryId: string;
  librarySlug: string;
  libraryName: string;
  libraryIcon: string;
  updatedAt: number;
}

export interface AiSnapshotItem {
  id: string;
  actionSummary: string;
  undone: boolean;
  createdAt: number;
}

export interface SnapshotUndoImpact {
  summary: string;
  affectedEntriesCount: number;
  warningText: string;
}

export interface SavedDashboardWidget extends DashboardWidget {
  librarySlug: string | null;
  pinnedOverview: boolean;
  sortOrder: number;
}

export type ReminderEvalStatus = 'pending' | 'remind' | 'achieved' | 'skip';

export interface ScheduledNotificationSlot {
  dateKey: string;
  timeHHmm: string;
  notificationId: string;
  signature?: string;
}

export interface ReminderRuntimeState {
  periodKey?: string;
  evaluatedDataCursor?: string;
  evaluatedAt?: number;
  isOfflineFallback?: boolean;
  status?: ReminderEvalStatus;
  headline?: string;
  message?: string;
  streakCount?: number;
  currentValue?: number;
  dismissedPeriodKey?: string;
  scheduledNotifications?: ScheduledNotificationSlot[];
}

export interface ReminderRuleRecord {
  id: string;
  libraryId: string | null;
  librarySlug: string | null;
  libraryName: string | null;
  libraryIcon: string | null;
  libraryColor: AccentTone | null;
  title: string;
  isEnabled: boolean;
  scheduleType: ReminderScheduleType;
  weekdays: number[];
  timeHHmm: string;
  mode: ReminderMode;
  period: ReminderPeriod;
  metricType: ReminderMetricType;
  metricFieldKey: string | null;
  dateFieldKey: string | null;
  targetValue: number;
  checkPrompt: string;
  remindText: string;
  state: ReminderRuntimeState;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface ReminderRuleInput {
  id?: string;
  librarySlug?: string | null;
  title: string;
  isEnabled?: boolean;
  scheduleType?: ReminderScheduleType;
  weekdays?: number[];
  timeHHmm?: string;
  mode?: ReminderMode;
  period?: ReminderPeriod;
  metricType?: ReminderMetricType;
  metricFieldKey?: string | null;
  dateFieldKey?: string | null;
  targetValue?: number;
  checkPrompt?: string;
  remindText?: string;
}

export interface FullBackupBundle {
  version: 2;
  exportedAt: string;
  libraries: Array<Record<string, unknown>>;
  libraryViews: Array<Record<string, unknown>>;
  entries: Array<Record<string, unknown>>;
  widgets: Array<Record<string, unknown>>;
  timelinePosts: Array<Record<string, unknown>>;
  timelineEntryLinks: Array<Record<string, unknown>>;
  reminderRules?: Array<Record<string, unknown>>;
}

export interface ArchitectFieldTypeChange {
  key: string;
  label: string;
  fromType: FieldType;
  toType: FieldType;
}

export interface ArchitectLibraryDiff {
  slug: string;
  name: string;
  entryCount: number;
  removedFields: Array<{ key: string; label: string; type: FieldType }>;
  typeChangedFields: ArchitectFieldTypeChange[];
  newlyRequiredFields: Array<{ key: string; label: string }>;
  hasDestructiveChanges: boolean;
}

export interface LibraryCatalogItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  aiPrompt?: string;
  icon: string;
  parentLibrarySlug?: string | null;
  isEnabled?: boolean;
  autoOrganize?: boolean;
  fields: FieldDef[];
  recentEntries?: Array<{ id: string; title: string }>;
}

export interface ConvertedFieldBackup {
  /** 字段在转换为关联字段前的原始类型 */
  fromType: FieldType;
  /** 转换前 entries.data_json 中是否存在该键 */
  hadValue: boolean;
  /** 转换前的原始值（仅 hadValue=true 时有意义） */
  prevValue?: unknown;
}

export interface DetachedSourceRecord {
  id: string;
  prevDataJson: string;
  /** 按字段记录本次解绑实际移除的目标 ID，用于撤销时仅恢复被移除的关联而不覆盖其他字段的新编辑 */
  removedByField?: Record<string, string[]>;
  /** 按字段记录非关联字段转换为关联字段前的原始类型与值，撤销方案及延迟恢复时据此无损还原 */
  convertedFields?: Record<string, ConvertedFieldBackup>;
}

export type SnapshotPayload =
  | {
      kind: 'entry_deleted';
      entry: Record<string, unknown>;
      detachedSources?: DetachedSourceRecord[];
      /** 当目标条目先于本来源条目被撤销恢复时，暂存待本条目恢复后补回的正向关联或字段原值 */
      deferredSelfRestores?: DetachedSourceRecord[];
      /** 记录级联删除前关联该条目的时间线链接，撤销删除时同步还原 */
      detachedTimelineLinks?: Array<Record<string, unknown>>;
      /** 删除条目后同步清理掉的孤儿 topic_sync 时间线动态，撤销删除时一并还原 */
      deletedTopicSyncPosts?: Array<Record<string, unknown>>;
    }
  | {
      kind: 'library_deleted';
      library: Record<string, unknown>;
      libraryViews: Array<Record<string, unknown>>;
      entries: Array<Record<string, unknown>>;
      widgets: Array<Record<string, unknown>>;
      reminderRules?: Array<Record<string, unknown>>;
      detachedChildLibraries?: Array<{
        id: string;
        parent_slug: string | null;
        show_on_home: number;
      }>;
      detachedSources?: DetachedSourceRecord[];
      /** 当目标条目先于本库条目被撤销恢复时，暂存待本库条目恢复后补回的正向关联或字段原值 */
      deferredSelfRestores?: DetachedSourceRecord[];
      /** 记录级联删除前关联该库条目的时间线链接，撤销删库时同步还原 */
      detachedTimelineLinks?: Array<Record<string, unknown>>;
      /** 删除分类后同步清理掉的孤儿 topic_sync 时间线动态，撤销删分类时一并还原 */
      deletedTopicSyncPosts?: Array<Record<string, unknown>>;
    }
  | {
      kind: 'architect_plan';
      /** 记录本次方案实际新建分类的精确 ID，撤销时按 ID 核对身份，避免误删后来复用同 slug 新建的分类 */
      createdLibraries: Array<{ id: string; slug: string }>;
      previousLibraries: Array<Record<string, unknown>>;
      previousLibraryViews: Array<Record<string, unknown>>;
      createdWidgetIds: string[];
      createdReminderRuleIds?: string[];
      previousReminderRules?: Array<Record<string, unknown>>;
      /** 记录方案变更 relation 字段时从记录裁剪/转换的原值与顺序，撤销方案时无损还原 */
      trimmedSources?: DetachedSourceRecord[];
    }
  | {
      kind: 'timeline_organized';
      postId: string;
      previousPost: Record<string, unknown>;
      previousLinks: Array<Record<string, unknown>>;
      createdEntryIds: string[];
      replacedEntries?: Array<Record<string, unknown>>;
      replacedDetachedSources?: DetachedSourceRecord[];
      replacedDeferredSelfRestores?: DetachedSourceRecord[];
    }
  | {
      kind: 'timeline_post_deleted';
      post: Record<string, unknown>;
      links: Array<Record<string, unknown>>;
      deletedEntries: Array<Record<string, unknown>>;
      detachedSources?: DetachedSourceRecord[];
      deferredSelfRestores?: DetachedSourceRecord[];
    };

export interface RawEntryRow {
  id: string;
  library_id: string;
  title_summary: string;
  data_json: string;
  created_at: number;
  updated_at: number;
}

export interface RawTimelinePostRow {
  id: string;
  occurred_date: string;
  occurred_at: number;
  raw_input: string;
  narrative: string;
  images_json: string;
  status: TimelinePostStatus;
  source: TimelinePostSource;
  error_message: string | null;
  created_at: number;
  updated_at: number;
}

export interface RawTimelineLinkRow {
  id: string;
  post_id: string;
  entry_id: string;
  link_role: TimelineLinkRole;
  sort_order: number;
  created_at: number;
  title_summary: string;
  library_id: string;
  data_json: string;
}

export interface ForwardRelRow {
  source_entry_id: string;
  field_key: string;
  target_id: string;
  target_title: string;
  target_lib_id: string;
  target_data_json: string;
}

export interface BackRelRow {
  target_entry_id: string;
  field_key: string;
  source_id: string;
  source_title: string;
  source_lib_id: string;
  source_data_json: string;
}
