# 拾录 · Folio — 本地优先的 AI 日常生活记录

纯单机离线优先（Local-First）的日常记录与专题整理应用，基于 **Expo SDK 58 + TypeScript + `expo-sqlite` / `sql.js` + `Zod v4` + `deepseek-flash`（BYOK）** 构建。

以「先随手记下这一刻，再按需沉淀为专题与统计」为核心体验：日常随手一句话、一张图或一段语音 0ms 落盘至时间线，由后台 AI 自动归类到对应专题并建立双向关联；未配置 API Key 或离线状态下同样完整可用。

## 四大核心页面

1. **日常（Daily Timeline）**
   - **按日分页 + 0ms 直存与后台自动归类**：支持标题栏月历跳日、前后日步进与左右滑动翻页；右下角悬浮胶囊弹出随手记面板（支持文字、拍照/相册选图、16kHz WAV 语音转写 `/v1/tools/asr`、跨日补记与手动分类录入）。发送即入时间线，已连接 DeepSeek 时自动后台整理并拆解至已启用的专题分类（跨日业务日期自动归档并支持一键跳转查看、一键撤销）。
   - **默认只读查看 + 离线无 Key 降级**：点击动态默认展开只读详情面板（可无缝切入编辑或跳转关联条目）；离线或未配置 API Key 时安全留存在本地「待整理」队列，连接后可一键批量整理。
2. **专题（Topics）**
   - **双层对称架构 + 数据驱动 AI 规则**：开箱预置 5 个高频日常分类（`日记`、`物品与购物`、`消费记录`、`阅读书架` 与子分类 `阅读记录`），每张表自带专属 `aiPrompt` 识别边界与字段级 `aiHint`。右上角「管理」集中开关分类、启用静态按需扩展模板库（如 `影视游`、`家庭药箱与用药记录`）、细调字段视图与唤起带破坏性变更 Diff 预览的 **AI 分类结构定制**。
   - **多视图与双向联动**：支持跨专题实时检索与 **列表卡片（筛选/排序/条件提醒高亮）、海报画廊、交互日历、专题统计** 4 类视图；手动增删改记录自动同步「日常」时间线，条目详情页支持「来自日常」一键定位回原动态。
3. **统计（Stats）**
   - **离线 SQL 图表看板**：支持「总览」置顶筛选、排序管理与按启用分类分页查看 KPI 指标、柱状图、折线图、饼图。
   - **AI 数据分析师**：右下角「问数据」胶囊挂载 `PRAGMA query_only = ON` 本地只读 SQLite 查询工具多轮校验真实数据，杜绝算术幻觉，生成的图表可一键固定到统计页或对应专题。
4. **设置（Settings）**
   - **外观主题、提醒激励与本地助手配置**：支持 **跟随系统 / 浅色 / 深色** 全局主题切换、全站定期提醒与打卡激励规则集中开关/新建，以及本机 DeepSeek API Key、思考深度与联网补充开关配置。
   - **纯本地隐私与可逆保护**：所有数据、图片与密钥仅存本机，提供本地数据概览快捷跳转、操作快照增量撤销与完整 **JSON v2** 备份导出/恢复。

## 技术架构亮点

- **干净的 v4 SQLite Schema（WAL + JSON1）**：
  - 核心表：`libraries`、`library_views`、`library_relations`、`entries`、`entry_relations`、`timeline_posts`、`timeline_entry_links`、`dashboard_widgets`、`reminder_rules`、`ai_snapshots`。
  - 分类结构变更零 `ALTER TABLE` 风险，自动同步编译逻辑只读 SQL 视图 `v_<slug>`；Web 预览自动切换至 WASM `sql.js` + IndexedDB 持久化驱动。
- **双引擎定期提醒与正向激励**：
  - 支持专题/子分类级（如「阅读记录」每日打卡、每周时长累计）零 Token 本地计数求和与连续达成 Streak 计算（`local_habit`），以及按自然语言 Prompt 结合只读 SQL 工具核对今日记录的智能检查（`ai_prompt`，带 SQLite 持久化写游标缓存防重与离线降级），配合滚动 7 天单次系统通知（当天提前打卡即刻精准撤销当日锁屏提醒，不影响明日提醒）。
- **跨分类关联、汇总与零 `eval` 公式引擎**：
  - 独立关系边表 `entry_relations` 与 `library_relations` 支持主从父子分类、正向引用与反向回链（Backlinks），具备必填关联删除保护与增量快照撤销。
  - 支持正向及 `reverse:<slug>.<fieldKey>` 反向 `SUM / AVG / COUNT / MIN / MAX` 汇总，内置递归下降安全公式解析器（`DAYS_SINCE`、`DAYS_UNTIL`、`TODAY`、`ROUND`、`IF` 等）。
- **本地图片存储与孤儿清理**：图片压缩落盘至本地文档目录，备份恢复后自动清理无引用图片文件。

## 本地运行与测试

```bash
# 1. 类型检查、代码规范检查与自动化测试（单元测试 + 核心引擎验证）
npm run typecheck
npm run lint
npm test

# 2. 启动 Web 实时预览（自动使用 WASM SQLite + IndexedDB 持久化驱动）
npm run web

# 3. 生成 Android APK，产物位于 android/app/build/outputs/apk/{release,debug}/
npm run build:android:release
npm run build:android:debug

# 4. 在设备或模拟器上运行
npx expo run:android
npx expo run:ios
```

[完整更新记录](docs/releases/release-notes.md)
