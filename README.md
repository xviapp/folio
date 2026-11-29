# 拾录 · Folio — 本地优先的 AI 日常生活记录

纯单机离线优先（Local-First）的日常记录与专题整理应用，基于 **Expo SDK 58 + TypeScript + `expo-sqlite` / `sql.js` + `Zod v4` + `deepseek-flash`（BYOK）** 构建。

以「先随手记下这一刻，再按需沉淀为专题与统计」为核心体验：日常随手一句话、一张图或一段语音 0ms 落盘至时间线，由后台 AI 自动归类到对应专题并建立双向关联；未配置 API Key 或离线状态下同样完整可用。

## 四大核心页面

1. **日常（Daily Timeline）**
   - **0ms 直存 + 后台自动归类**：底部常驻输入栏支持文字、拍照/相册选图、16kHz WAV 语音转写（`/v1/tools/asr`）与手动分类录入。发送即入时间线，已连接 DeepSeek 时自动后台整理并拆解至已启用的专题分类（可选开启联网补充链接与资料），同时在动态卡片底部呈现可直达条目详情的实时摘要胶囊，支持一键撤销。
   - **优雅的离线 / 无 Key 降级**：离线或未配置 API Key 时，动态安全留存在本地「待整理」队列，联网或配置 Key 后可一键批量整理；随时支持编辑正文、日期与配图。
2. **专题（Topics）**
   - **双层对称架构**：开箱预置 5 个高频日常分类（`日记`、`物品与购物`、`消费记录`、`阅读书架` 与子分类 `阅读记录`）。支持跨专题实时检索；进入分类后可按需切换 **列表卡片（筛选/排序/条件提醒高亮）、海报画廊、交互日历、专题统计** 4 类视图。
   - **双向联动**：在专题页或详情页手动新增、修改、删除记录时，自动与「日常」时间线同步更新并清理孤儿同步动态；条目详情页集中展示字段信息、关联引用、子分类时间轴与「来自日常」回链。
3. **统计（Stats）**
   - **离线 SQL 图表看板**：支持「总览」置顶筛选、排序管理与按启用分类分页查看 KPI 指标、柱状图、折线图、饼图。
   - **AI 数据分析师**：挂载 `PRAGMA query_only = ON` 本地只读 SQLite 查询工具多轮校验真实数据，杜绝算术幻觉，生成的图表可一键固定到统计页或对应专题。
4. **设置（Settings）**
   - **按需扩展模板与隐藏结构定制**：二级页「分类与扩展模板」提供 **静态按需扩展模板库**（如 `影视游`、`家庭药箱与用药记录`），点「+ 启用」即实时建表建视图，不预置脏数据；点击任意分类即可精细配置字段、关联、汇总、公式、视图与自动同步开关，或唤起带破坏性变更 Diff 预览的 **AI 分类结构定制**。
   - **纯本地隐私与可逆保护**：所有数据、图片与 API Key 仅存本机，提供操作快照增量撤销与完整 **JSON v2** 备份导出/恢复。

## 技术架构亮点

- **干净的 v2 SQLite Schema（WAL + JSON1）**：
  - 核心表：`libraries`、`library_views`、`library_relations`、`entries`、`entry_relations`、`timeline_posts`、`timeline_entry_links`、`dashboard_widgets`、`ai_snapshots`。
  - 分类结构变更零 `ALTER TABLE` 风险，自动同步编译逻辑只读 SQL 视图 `v_<slug>`；Web 预览自动切换至 WASM `sql.js` + IndexedDB 持久化驱动。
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
