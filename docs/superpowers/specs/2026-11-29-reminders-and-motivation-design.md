# 定期提醒与打卡激励系统设计规格（Reminders & Motivation）

- **日期**：2026-11-29
- **状态**：待评审确认
- **适用范围**：Folio（拾录）iOS / Android / Web 本地优先客户端

---

## 1. 背景与设计目标

Folio 目前已完成「日常按日时间线 + 结构化专题库 + 表级 `aiPrompt` / 字段级 `aiHint` 数据驱动归类 + 只读统计分析」。在此基础上，需要提供一套**通用的表级与全局日程提醒/激励机制**，同时满足两类典型场景：

1. **确定性习惯打卡与正向激励**：例如为「阅读记录」设置每天 `21:00` 提醒阅读（或每周累计阅读 ≥ 120 分钟）。未打卡时准点通过手机系统通知与首页轻卡片温和提醒；一旦录入记录达标，立即撤回当晚待响通知，并在首页/专题页转化为连续打卡天数（Streak）正向激励。
2. **自然语言 AI 条件检查提醒**：例如配置定期规则 Prompt *“今天没有学习 Rust 的话提醒我，并结合最近几天的进度鼓励一句”*。到达设定时间后，由 AI 结合本地 SQLite（关联表与 `v_timeline` 日常流）判断当期是否需要提醒或已完成，避免机械死板的固定闹钟。

### 核心约束与原则
- **纯本地优先（Local-First & BYOK）**：无云端推送服务器；系统通知基于本地定时通知（`expo-notifications`），离线或未配置 API Key 时快捷打卡模式 100% 可用，AI 模式优雅降级为静态兜底提醒文案。
- **不瞎催、不刷屏**：下午已完成的打卡绝不在晚上继续弹通知催促；App 内仅在「日常」今天页与对应专题页展示克制的轻卡片（最多平铺 2 张，可一键跳过或收起）。
- **省电省 Token**：绝不依赖不可靠的手机锁屏后台网络唤醒；AI 评估基于**持久化 SQLite 数据游标**缓存，数据未发生写入时当期 0 重复 Token 消耗。
- **统一通用接口**：主分类、附属子分类（如「阅读记录」）与不绑定具体分类的「日常通用日程」共用同一张规则表与同一套配置 UI，且支持通过「AI 定制分类」一句话生成。

---

## 2. 数据库架构与数据模型

### 2.1 SQLite 表结构（`LATEST_SCHEMA_VERSION = 4`）

与 `library_views` 保持一致的解耦方式，仅新增一张独立表 `reminder_rules`，当期评估缓存、免打扰周期与本机通知排期收敛在单列 `state_json` 中：

```sql
CREATE TABLE IF NOT EXISTS reminder_rules (
  id TEXT PRIMARY KEY NOT NULL,
  library_id TEXT DEFAULT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  schedule_type TEXT NOT NULL DEFAULT 'daily',      -- 'daily' | 'weekly'
  weekdays_json TEXT NOT NULL DEFAULT '[]',         -- weekly 时存 [1..7]（1=周一, 7=周日）
  time_hhmm TEXT NOT NULL DEFAULT '21:00',          -- 'HH:mm' 24 小时制本地时间
  mode TEXT NOT NULL DEFAULT 'local_habit',         -- 'local_habit' | 'ai_prompt'
  period TEXT NOT NULL DEFAULT 'day',               -- 'day' | 'week'（local_habit 统计周期）
  metric_type TEXT NOT NULL DEFAULT 'count',        -- 'count' | 'sum'
  metric_field_key TEXT DEFAULT NULL,               -- metric_type='sum' 时的数值字段 key
  date_field_key TEXT DEFAULT NULL,                 -- 可选指定业务日期字段 key
  target_value REAL NOT NULL DEFAULT 1,             -- 达标阈值（默认 1 条）
  check_prompt TEXT NOT NULL DEFAULT '',            -- mode='ai_prompt' 时的自然语言检查与激励指令
  remind_text TEXT NOT NULL DEFAULT '',             -- 默认/锁屏通知兜底提醒短句
  state_json TEXT NOT NULL DEFAULT '{}',            -- 当期评估缓存、免打扰与本机已排期通知 ID
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reminder_rules_library
  ON reminder_rules(library_id, sort_order ASC);
```

- **平滑迁移**：在 `initCoreSchema(driver)` 中执行 `CREATE TABLE IF NOT EXISTS reminder_rules` 与索引创建，并将 `PRAGMA user_version` 升至 `4`。
- **归属语义**：
  - `library_id` 非空：归属指定专题分类（含子分类）；若所属分类被停用（`is_enabled = 0`），该分类下的提醒规则自动静默并撤回已注册的系统通知；若分类被删除，`ON DELETE CASCADE` 自动清理（删除前计入撤销快照）。
  - `library_id IS NULL`：代表挂在「日常」时间线上的**通用日程提醒**（如跨分类学习/运动检查）。

### 2.2 核心 TypeScript 类型与 `state_json` 结构

```ts
export type ReminderScheduleType = 'daily' | 'weekly';
export type ReminderMode = 'local_habit' | 'ai_prompt';
export type ReminderPeriod = 'day' | 'week';
export type ReminderMetricType = 'count' | 'sum';
export type ReminderEvalStatus = 'pending' | 'remind' | 'achieved' | 'skip';

export interface ScheduledNotificationSlot {
  dateKey: string;          // 'YYYY-MM-DD'
  timeHHmm: string;         // 'HH:mm'
  notificationId: string;   // expo-notifications 返回的本机标识符
}

export interface ReminderRuntimeState {
  periodKey?: string;               // 按天为 'YYYY-MM-DD'，按周为本周一日期 'week:YYYY-MM-DD'
  evaluatedDataCursor?: string;     // SQLite 持久化写入游标，防重启失效与防重复调 AI
  evaluatedAt?: number;
  isOfflineFallback?: boolean;      // AI 规则因无 Key/断网降级时为 true，恢复后允许重评
  status?: ReminderEvalStatus;
  headline?: string;
  message?: string;
  streakCount?: number;             // 连续达标天数或周数
  currentValue?: number;            // local_habit 当前已完成值
  dismissedPeriodKey?: string;      // 用户点 × 免打扰/收起对应的 periodKey
  scheduledNotifications?: ScheduledNotificationSlot[];
}
```

### 2.3 备份恢复与操作快照兼容

1. **v2 完整备份（`FullBackupBundle`）**：
   - 导出时新增可选字段 `reminderRules: Array<Record<string, unknown>>`；
   - 导入旧版不含 `reminderRules` 的 v2 备份时默认视为空数组；导入含 `reminderRules` 的备份时，**自动清空每条规则 `state_json` 中的 `scheduledNotifications`**，避免把旧设备上的通知句柄带入新设备，导入完成后由通知调度器统一重新编排。
2. **增量撤销快照（`SnapshotPayload`）**：
   - `library_deleted` 快照记录该分类关联的 `reminderRules`，撤销删库时无损还原；
   - `architect_plan` 快照记录 `createdReminderRuleIds` 与 `previousReminderRules`，支持撤销 AI 定制生成的提醒规则。
3. **AI 建筑师协议扩展（`ArchitectPlanSchema`）**：
   - 在 `ArchitectPlanSchema` 中增加 `reminderRules: z.array(ReminderBlueprintSchema).default([])`（通过可选 `librarySlug?: string` 指向同方案新建或已有的分类，在 `applyArchitectPlanInternal` 落盘分类后解析为对应 `library_id`；省略 `librarySlug` 则作为日常通用规则），允许用户在「AI 定制分类」中一句话同时建表并配好定期提醒（例如 *“建个背单词打卡表，每天晚上 9 点半没背的话提醒我”*）。

---

## 3. 模块职责与数据流设计

系统拆分为 4 个边界清晰、可独立测试的模块：

### 3.1 存储层：`RemindersStore`（`src/db/stores/reminders-store.ts`）
- 提供纯同步 CRUD：`listReminderRules(options?: { librarySlug?: string; enabledOnly?: boolean })`、`getReminderRuleById`、`upsertReminderRule`、`setReminderRuleEnabled`、`updateReminderRuntimeState`、`deleteReminderRule`。
- 在 `OmniRepository` 中暴露对应方法，新增专用轻量订阅或复用核心订阅：规则配置增删改触发数据通知，纯后台写入 `scheduledNotifications` 句柄不触发全站无关重渲染。

### 3.2 评估引擎：`reminder-engine`（`src/engine/reminder-engine.ts`）

#### （1）持久化数据游标（`computeReminderDataCursor`）
为避免进程重启后内存 `revision` 归零导致缓存误判，采用 SQLite 聚合游标：
- 若规则绑定某分类 `L`：查询 `entries`（该分类）与 `timeline_posts` 的 `COUNT(*)` 及 `MAX(updated_at)` 拼成游标字符串；
- 若为通用日程规则（`library_id IS NULL`）：查询全库启用分类 `entries` 与 `timeline_posts` 的 `COUNT(*)` 及 `MAX(updated_at)`。

#### （2）`local_habit` 确定性评估（0ms 同步）
- **记录日期与指标提取**：优先取规则指定的 `dateFieldKey`（若为合法 `YYYY-MM-DD`），其次取分类首个 `date` 类型字段，再次回退为 `formatLocalDate(entry.createdAt)`；通用规则（`library_id IS NULL`）固定按 `timeline_posts.occurred_date` 统计动态条数（`metric_type = 'count'`），仅绑定具体分类时开放数值/金额字段求和（`metric_type = 'sum'`）。
- **当期进度与连续天数（Streak）**：
  - `period = 'day'`：统计今日 `todayStr` 达标情况；从今日（若今日已达标）或昨日（若今日未达标）起按自然日向前连续回溯达标天数，得到 `streakCount`。
  - `period = 'week'`：以本地周一至周日为一个自然周统计进度，按周向前连续回溯得到连续达标周数 `streakCount`。
- **状态判定**：
  - `currentValue >= targetValue` → `status = 'achieved'`，生成紧凑激励文案（如 `已连续达标 5 天 · 今日已完成 35 分钟`）；
  - 未达标且今日命中 `schedule_type`（每天，或今日星期在 `weekdays` 内）且当前时刻 `>= time_hhmm` → `status = 'remind'`，展示 `remind_text`（或默认温和提示，若前一日有连续记录则附带 `已连续坚持 N 天，今天也别断档哦`）；
  - 其余未到点情况 → `status = 'pending'`（界面隐形）。

#### （3）`ai_prompt` 智能检查评估（按需异步 + 游标缓存）
- **触发门控**：
  - 自动检查仅在「今日属于排期日」且「当前本地时间 `>= time_hhmm`」时触发；用户在配置界面点击「试跑一下」时可通过 `force: true` 立即触发预览。
  - 若 `state.periodKey === todayKey && state.evaluatedDataCursor === currentCursor && !state.isOfflineFallback && state.status !== 'pending'`，**直接命中本地缓存返回，0 网络请求**。
- **`runReminderCheckAgent`（`src/ai/agents.ts`）**：
  - 输入上下文：今天日期与星期、当前时间、规则标题与 `check_prompt`、最近 7 天 `v_timeline` 动态摘要、关联分类（若有）字段定义与最近 15 条记录摘要，并挂载只读 `execute_readonly_sql` 工具供模型按需精确查库。
  - 输出 Zod 协议 `ReminderCheckResultSchema`：
    ```ts
    z.object({
      status: z.enum(['remind', 'achieved', 'skip']),
      headline: z.string().max(40),
      message: z.string().max(140),
    })
    ```
  - 语义：`remind`（尚未完成需提醒）、`achieved`（已完成并给出简短正向激励）、`skip`（按 Prompt 语义今日无需提醒，如非工作日）。
- **无 Key / 断网优雅降级**：
  - 若未配置 DeepSeek API Key 或网络请求报错，不抛未捕获异常，回退写入 `{ status: 'remind', headline: rule.title, message: rule.remindText || '到时间检查今日计划啦', isOfflineFallback: true }`，后续配置好 Key 或网络恢复后可自动重评。

### 3.3 系统通知调度器：`notification-scheduler`（`src/engine/notification-scheduler.ts`）

- **依赖引入**：接入 Expo 官方 `expo-notifications`（在 `app.json` 配置插件；Web 端与 Node 测试环境自动使用无副作用内存/空适配器，支持依赖注入单测）。
- **滚动 7 天单次定时编排（核心防误删机制）**：
  - 计算每条启用规则在未来 7 天内的具体触发时间点列表 `(dateKey, timeHHmm, triggerTimestamp)`。
  - **动态过滤今日时间点**：若规则在 `todayKey` 的状态已为 `'achieved'`、`'skip'`，或 `dismissedPeriodKey === todayKey`，则**剔除今日触发点**。
  - 与 `state.scheduledNotifications` 做增量对齐：
    1. 取消已过期、规则已关闭或**今日刚刚打卡达成需撤回**的通知 `notificationId`；
    2. 为尚未排期的未来槽位调用 `scheduleNotificationAsync` 注册单次 `DATE` 触发通知（通知标题为规则 `title`，正文为 `remind_text` 或默认提示，`data: { reminderRuleId, targetLibrarySlug }`）；
    3. 将最新槽位列表写回 `state_json`。
- **通知点击跳转**：在根布局或协调器注册 `addNotificationResponseReceivedListener`，点击通知后自动跳转至首页今日时间线（`/(tabs)?date=<todayStr>`），触发当期即时评估并展示顶部提醒卡。

---

## 4. 通用配置 UI 与提醒激励卡片设计

### 4.1 通用规则配置组件与三处入口

抽离通用列表与编辑组件 `RemindersConfigSection.tsx` + `ReminderRuleEditorModal.tsx`，在三处无缝复用：

1. **分类结构编辑器第 4 分段页（主表与子表通用）**：
   - `SchemaEditorModal` 顶部分段栏扩展为：`基础` · `字段 (N)` · `视图 (N)` · **`提醒 (N)`**。
   - 在任意分类（如「阅读书架」「阅读记录」「消费记录」或自定义表）中均可直接增删改本表的定期提醒规则。
2. **专题工作区顶栏快捷铃铛**：
   - `library/[slug].tsx` 顶栏右侧增加铃铛按钮 `bell`（当本专题或其子专题存在启用规则时显示品牌色圆点），点击直接打开聚焦本专题的提醒管理弹窗。
3. **设置页「提醒与激励」汇总组 + 通用日程提醒**：
   - `settings.tsx` 新增「提醒与激励」分组卡片：集中展示全部已建规则的名称、触发时间、归属分类标签与快捷 `Switch` 开关，并提供 **`+ 新建日程提醒`** 按钮（默认创建 `library_id = NULL` 的日常通用规则，也可下拉选择绑定具体分类），同时显示系统通知权限状态与一键开启引导。
4. **AI 定制预览**：
   - `ArchitectPlanView` 同步展示方案中包含的 `reminderRules` 预览芯片（时间 + 模式 + 摘要）。

#### 规则编辑表单交互细节
- **名称**：如「睡前阅读 20 分钟」「每日 Rust 学习检查」。
- **频率与时间**：
  - 切换 `每天` / `每周指定日`（周一~周日多选圆钮）；
  - 时间提供 `08:30` · `12:30` · `20:00` · `21:30` 快捷预设胶囊 + `HH:mm` 精确输入。
- **模式分段切换**：
  - **快捷打卡**：选周期（`每天` / `每周`）、统计方式（`记录条数 ≥ N` 或 `数值字段求和 ≥ N`，自动列出本表 `number`/`currency` 字段如 `阅读时长`）与提醒短句。
  - **AI 分析提醒**：多行输入 `checkPrompt`（附示例胶囊，如 *“今天没有学习 xxx 的话提醒我”*、*“汇总今天开销并温和提醒控制预算”*）+ 锁屏通知短句，底部附 **「试跑一下」** 按钮当场运行 `runReminderCheckAgent` 预览返回卡片。

### 4.2 App 内顶部轻卡片：`ReminderNudgeBar`（`src/components/reminders/ReminderNudgeBar.tsx`）

- **挂载位置与克制原则**：
  - **日常页（`index.tsx`）**：仅当 `selectedDate === todayStr && !isCrossDayMode` 时渲染在控制栏下方（翻阅历史日期或搜索模式绝对隐藏）。
  - **专题详情页（`library/[slug].tsx`）**：仅渲染归属当前专题（及其子专题）且当期处于 `'remind'` 或 `'achieved'`（未收起）的卡片。
  - **折叠上限**：超过 2 张生效卡片时默认展示前 2 张，底部附轻量「展开其余 N 项提醒」按钮。
- **双态视觉与动作（全面适配浅色/深色主题 Token）**：
  - **待完成提醒态（`'remind'`）**：暖色/品牌柔和底框，左侧闹钟/AI 图标 + 标题与文案，右侧主按钮 **「去记录」**（绑定分类则直接拉起该分类录入表单，通用日程规则则拉起今日随手记面板）与 `×` 关闭钮（标记当期 `dismissedPeriodKey` 并立即撤回今日系统通知）。
  - **达成激励态（`'achieved'`）**：翠绿柔和底框，展示 `🔥 连续 N 天/周` 胶囊徽章 + 达成数值或 AI 鼓励短句，右侧 `×` 可收起当期卡片。

---

## 5. 测试验证计划

1. **Schema 与存储层单测（`tests/reminders.test.ts`）**：
   - 验证 `v3 -> v4` 平滑升级建表、`RemindersStore` 增删改查、分类删除级联清理与撤销还原、v2 备份导入导出自动剥离旧设备 `scheduledNotifications`、Architect 方案创建与撤销提醒规则。
2. **本地打卡与 Streak 回溯单测**：
   - 验证按天/按周条数统计与数值字段求和（如 `reading_logs.duration_min >= 30`）；
   - 验证跨月、跨年边界下的连续打卡天数（Streak）与连续周数准确计算，以及未到设定时刻返回 `'pending'`、到点未完成返回 `'remind'`、完成后立即翻转 `'achieved'`。
3. **AI 检查游标缓存与降级单测**：
   - 注入确定性 Mock AI Runner，验证同一天数据未变更时多次评估仅调用 1 次 AI；写入新日常或新条目后游标推进自动重评；`status = 'skip'` 静默不展示；无 API Key 时安全降级为静态提醒文案且 `isOfflineFallback = true`。
4. **通知编排与精准撤回单测**：
   - 注入内存 Mock Notification Adapter，验证未来 7 天 `daily` / `weekly` 时间槽生成；模拟用户在 `16:00` 录入阅读记录达成目标后，断言 `21:00` **今日**通知被立即 `cancel`，而未来 6 天的通知完整保留。
5. **静态与全量回归检查**：
   - 通过 `npm run typecheck`、`npx eslint .`（含 React Compiler 规则与 `readAtRevision` 响应式缓存校验）以及既有全部单测与核心引擎测试。
