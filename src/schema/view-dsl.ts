import { z } from 'zod';
import { FieldDefSchema } from './field-defs';

export const HighlightToneEnum = z.enum(['danger', 'warning', 'success', 'info']);
export type HighlightTone = z.infer<typeof HighlightToneEnum>;

export const HighlightOperatorEnum = z.enum([
  'lt',
  'gt',
  'lte',
  'gte',
  'eq',
  'contains',
  'days_until_lt',
  'is_true',
]);

export const HighlightRuleSchema = z.object({
  fieldKey: z.string(),
  operator: HighlightOperatorEnum,
  value: z.union([z.string(), z.number()]).optional(),
  tone: HighlightToneEnum,
  badgeText: z.string().optional().describe('命中规则时显示的提醒胶囊文案，如 临期预警 / 库存不足'),
});

export type HighlightRule = z.infer<typeof HighlightRuleSchema>;

export const CardViewConfigSchema = z.object({
  titleFieldKey: z.string(),
  subtitleFieldKey: z.string().optional(),
  coverImageFieldKey: z.string().optional(),
  rightBadgeFieldKey: z.string().optional(),
  footerMetricKeys: z.array(z.string()).max(4).default([]),
  sortFieldKey: z.string().optional(),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  highlightRules: z.array(HighlightRuleSchema).default([]),
});

export type CardViewConfig = z.infer<typeof CardViewConfigSchema>;

export const GalleryViewConfigSchema = z.object({
  titleFieldKey: z.string(),
  subtitleFieldKey: z.string().optional(),
  coverImageFieldKey: z.string().optional(),
  badgeFieldKey: z.string().optional(),
  ratingFieldKey: z.string().optional(),
});

export type GalleryViewConfig = z.infer<typeof GalleryViewConfigSchema>;

export const CalendarViewConfigSchema = z.object({
  dateFieldKey: z.string(),
  titleFieldKey: z.string(),
  metricFieldKey: z.string().optional(),
  tagFieldKey: z.string().optional(),
});

export type CalendarViewConfig = z.infer<typeof CalendarViewConfigSchema>;

export const ChartTypeEnum = z.enum(['kpi_number', 'bar', 'line', 'pie']);
export type ChartType = z.infer<typeof ChartTypeEnum>;

export const AccentToneEnum = z.enum(['teal', 'amber', 'rose', 'blue', 'emerald', 'slate']);
export type AccentTone = z.infer<typeof AccentToneEnum>;

export const DashboardWidgetSchema = z.object({
  id: z.string(),
  title: z.string(),
  subtitle: z.string().optional(),
  chartType: ChartTypeEnum,
  readonlySql: z
    .string()
    .describe('仅针对逻辑视图 v_<slug> 和 entry_relations 的只读 SELECT SQL 语句'),
  xKey: z.string().optional().describe('分类轴/时间轴对应的 SQL 返回列名'),
  yKey: z.string().describe('数值轴/KPI 主指标对应的 SQL 返回列名'),
  unitPrefix: z.string().optional(),
  unitSuffix: z.string().optional(),
  accentTone: AccentToneEnum.default('teal'),
});

export type DashboardWidget = z.infer<typeof DashboardWidgetSchema>;

export const LibraryViewTypeEnum = z.enum(['card', 'gallery', 'calendar', 'stats']);
export type LibraryViewType = z.infer<typeof LibraryViewTypeEnum>;

export const DEFAULT_VIEW_LABELS: Record<LibraryViewType, string> = {
  card: '列表',
  gallery: '画廊',
  calendar: '日历',
  stats: '统计',
};

export function getDefaultViewLabel(viewType: LibraryViewType): string {
  return DEFAULT_VIEW_LABELS[viewType] ?? '列表';
}

export const LibraryViewBlueprintSchema = z.object({
  name: z.string().min(1).describe('视图显示名称，如 列表 / 封面墙 / 消费日历 / 数据统计'),
  viewType: LibraryViewTypeEnum.describe(
    '视图表现类型：card(列表) | gallery(画廊) | calendar(日历) | stats(统计)'
  ),
});
export type LibraryViewBlueprint = z.infer<typeof LibraryViewBlueprintSchema>;

export const LibraryLayoutBundleSchema = z.object({
  card: CardViewConfigSchema,
  gallery: GalleryViewConfigSchema.optional(),
  calendar: CalendarViewConfigSchema.optional(),
});

export type LibraryLayoutBundle = z.infer<typeof LibraryLayoutBundleSchema>;

export const LibraryBlueprintSchema = z.object({
  slug: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .describe('英文蛇形唯一标识，如 daily_bills，系统将自动创建视图 v_daily_bills'),
  name: z.string().min(1).describe('分类中文名称，如 消费记录'),
  description: z.string().default('').describe('展示在界面上的简短分类简介（给用户阅读）'),
  aiPrompt: z
    .string()
    .max(500)
    .optional()
    .describe(
      '可选：给 AI 的专属识别归入/排除边界、图文提取重点、跨表联动规则与统计口径说明（仅注入 AI 上下文）'
    ),
  icon: z.string().default('📦').describe('单个代表性 Emoji 图标'),
  color: AccentToneEnum.default('teal'),
  parentLibrarySlug: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .optional()
    .describe(
      '可选：若为附属子分类（如阅读记录归属阅读书架），填主分类的英文 slug；独立主分类省略此字段'
    ),
  showOnHome: z
    .boolean()
    .optional()
    .describe('是否在专题页独立展示卡片；独立主分类默认 true，附属子分类建议填 false 收纳进主分类内部'),
  isEnabled: z
    .boolean()
    .optional()
    .describe('是否启用该分类（默认 true；未启用的分类不会显示在专题页与默认日常归档中）'),
  autoSyncTimeline: z
    .boolean()
    .optional()
    .describe('在该分类中直接新增记录时，是否自动同步生成一条日常时间线动态（默认 true）'),
  autoOrganize: z
    .boolean()
    .optional()
    .describe(
      '是否允许日常时间线 AI 自动归类向本分类新建草稿（默认 true；纯静态参考资料库可设为 false 仅允许关联引用）'
    ),
  fields: z.array(FieldDefSchema).min(1),
  viewList: z
    .array(LibraryViewBlueprintSchema)
    .min(1)
    .optional()
    .describe(
      '按需决定的有序视图表现列表（落盘到独立 library_views 表）。只放该分类真正需要的视图、自定义名称与先后顺序，不要硬塞无用画廊/日历/统计；纯清单类只放 1 项 card 即可'
    ),
  views: LibraryLayoutBundleSchema,
});

export type LibraryBlueprint = z.infer<typeof LibraryBlueprintSchema>;

export const ReminderScheduleTypeEnum = z.enum(['daily', 'weekly']);
export type ReminderScheduleType = z.infer<typeof ReminderScheduleTypeEnum>;

export const ReminderModeEnum = z.enum(['local_habit', 'ai_prompt']);
export type ReminderMode = z.infer<typeof ReminderModeEnum>;

export const ReminderPeriodEnum = z.enum(['day', 'week']);
export type ReminderPeriod = z.infer<typeof ReminderPeriodEnum>;

export const ReminderMetricTypeEnum = z.enum(['count', 'sum']);
export type ReminderMetricType = z.infer<typeof ReminderMetricTypeEnum>;

export const ReminderBlueprintSchema = z.object({
  id: z.string().optional(),
  librarySlug: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .optional()
    .describe('可选：绑定的专题分类英文 slug；省略时作为挂在日常时间线上的通用日程提醒'),
  title: z.string().min(1).max(60).describe('提醒规则名称，如 每日阅读打卡 或 Rust学习检查'),
  isEnabled: z.boolean().optional().describe('是否启用该提醒规则（默认 true）'),
  scheduleType: ReminderScheduleTypeEnum.optional().describe('触发频率：daily 每天，weekly 每周指定日（默认 daily）'),
  weekdays: z
    .array(z.number().int().min(1).max(7))
    .optional()
    .describe('weekly 模式下触发的星期列表（1=周一 … 7=周日）；daily 模式下留空数组或省略'),
  timeHHmm: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional()
    .describe('24 小时制本地触发时间，如 21:00（默认 21:00）'),
  mode: ReminderModeEnum.optional().describe(
    'local_habit 为零 Token 本地计数/求和打卡提醒；ai_prompt 为按自然语言条件调用 AI 分析提醒（默认 local_habit）'
  ),
  period: ReminderPeriodEnum.optional().describe('local_habit 统计周期：day 按天，week 按自然周（默认 day）'),
  metricType: ReminderMetricTypeEnum.optional().describe('count 统计条数，sum 累加数值字段（默认 count）'),
  metricFieldKey: z
    .string()
    .optional()
    .describe('metricType=sum 时要累加的数值或金额字段 key，如 duration_min'),
  dateFieldKey: z.string().optional().describe('可选：指定统计日期字段 key，省略则自动取首个日期字段'),
  targetValue: z.number().positive().optional().describe('达标目标阈值，如 1 条或 30 分钟（默认 1）'),
  checkPrompt: z
    .string()
    .max(400)
    .optional()
    .describe('mode=ai_prompt 时的自然语言检查与激励指令，如“今天没有学习 Rust 的话提醒我”'),
  remindText: z
    .string()
    .max(140)
    .optional()
    .describe('默认提醒文案（也是锁屏本地通知文案），如“睡前翻几页书吧”'),
});

export type ReminderBlueprint = z.infer<typeof ReminderBlueprintSchema>;
