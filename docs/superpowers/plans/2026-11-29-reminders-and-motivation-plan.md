# 定期提醒与打卡激励系统实施计划

基于已确认规格文档 `docs/superpowers/specs/2026-11-29-reminders-and-motivation-design.md`，按以下 5 个高内聚阶段实施与验收：

## 阶段 1：依赖、Schema 与数据库存储层（SQLite v4）
1. 安装 Expo SDK 58 匹配版本 `expo-notifications@~58.1.9`，并在 `app.json` 配置 `expo-notifications` 插件及 Android 通知权限（`POST_NOTIFICATIONS`、`SCHEDULE_EXACT_ALARM` / `RECEIVE_BOOT_COMPLETED` 由插件托管）。
2. 在 `src/schema/view-dsl.ts` 与 `src/ai/schemas.ts` 增加 `ReminderBlueprintSchema`、`ReminderCheckResultSchema` 并扩展 `ArchitectPlanSchema`（`reminderRules`）。
3. 在 `src/db/models.ts` 定义 `ReminderRuleRecord`、`ReminderRuleInput`、`ReminderRuntimeState` 等类型，扩展 `FullBackupBundle` 与 `SnapshotPayload`。
4. 在 `src/db/migrations.ts` 新增 `reminder_rules` 表与 `idx_reminder_rules_library` 索引，`LATEST_SCHEMA_VERSION` 升至 `4`。
5. 新建 `src/db/stores/reminders-store.ts`，提供同步 CRUD、按分类/启用状态筛选、运行态静默更新与备份恢复清理 `scheduledNotifications`；接入 `OmniRepository`、`backup.ts` 与 `snapshots-store.ts`（删库快照与 Architect 方案撤销）。

## 阶段 2：双模式评估引擎与 AI 检查 Agent
1. 在 `src/engine/date.ts` 补充本地星期几（`1..7`）、自然周周一日期（`getLocalWeekMonday`）与未来 7 天触发时间槽推算工具函数。
2. 在 `src/ai/prompts.ts` 与 `src/ai/agents.ts` 新增 `buildReminderCheckSystemPrompt` 与 `runReminderCheckAgent`，基于只读 SQL 工具与最近 7 天动态/关联表记录输出结构化 `{ status, headline, message }`。
3. 新建 `src/engine/reminder-engine.ts`：
   - 计算持久化 SQLite 数据游标 `computeReminderDataCursor`；
   - 同步评估 `local_habit`（按天/按周计数或数值字段求和、跨月跨年连续达标 Streak 回溯）；
   - 按需异步评估 `ai_prompt`（时间窗门控、游标缓存防重复请求、无 Key/离线降级回退、支持编辑器 `force: true` 立即试跑）。

## 阶段 3：系统通知滚动 7 天调度器与全局协调
1. 新建 `src/engine/notification-scheduler.ts`（及 Web/Node 安全适配层）：
   - 权限查询与请求接口；
   - 滚动 7 天单次 `DATE` 通知增量对齐，当期 `achieved` / `skip` / `dismissed` 时精准取消今日待响通知并保留后续日期通知；
   - 通知点击监听回调。
2. 新建 `src/context/reminder-context.tsx` 并挂载到根布局 `_layout.tsx`：
   - 监听 `revision` 与前台激活（`AppState`），即时同步 `local_habit` 状态、后台异步跑到期 `ai_prompt` 规则并同步系统通知；
   - 点击系统通知跳转今日时间线。

## 阶段 4：通用配置 UI 与 App 内提醒激励轻卡片
1. 新建 `src/components/reminders/ReminderRuleEditorModal.tsx` 与 `src/components/reminders/RemindersConfigSection.tsx`（支持每天/每周指定日、快捷时间预设、快捷打卡 vs AI 分析提醒切换、AI「试跑一下」即时预览）。
2. 新建 `src/components/reminders/ReminderNudgeBar.tsx`（待完成提醒态 + 连续打卡激励态，最多平铺 2 张可展开，支持一键「去记录」与当期免打扰收起）。
3. 接入四处界面：
   - `SchemaEditorModal.tsx` 新增第 4 分段页 `提醒 (N)`；
   - `src/app/library/[slug].tsx` 顶栏新增铃铛快捷管理弹窗与本专题顶部激励/提醒卡；
   - `src/app/(tabs)/index.tsx` 今日视图顶部挂载 `ReminderNudgeBar`；
   - `src/app/(tabs)/settings.tsx` 新增「提醒与激励」汇总开关组与 `+ 新建日程提醒`；
   - `ArchitectPlanView.tsx` 展示 AI 定制方案附带的提醒规则预览。

## 阶段 5：自动化测试与全量校验
1. 新建 `tests/reminders.test.ts` 覆盖：SQLite v4 升级、CRUD、级联删库与快照撤销、备份恢复剥离通知 ID、按天/按周打卡与跨月跨年 Streak、AI 游标缓存与降级、滚动 7 天通知创建与打卡精准撤回今日通知。
2. 运行 `npm run typecheck`、`npx eslint .` 与 `npm test`，确保全绿零警告。
