import type { SyncSqlDriver } from './types';

export const LATEST_SCHEMA_VERSION = 4;
export const MAX_AI_SNAPSHOTS = 20;

export const TIMELINE_VIEW_SQL = `
DROP VIEW IF EXISTS v_timeline;
CREATE VIEW v_timeline AS
SELECT
  id AS _id,
  occurred_date,
  occurred_at,
  narrative,
  raw_input,
  status,
  source,
  created_at,
  updated_at
FROM timeline_posts;
`;

export const CORE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS libraries (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  ai_prompt TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '📦',
  color TEXT NOT NULL DEFAULT 'teal',
  parent_slug TEXT DEFAULT NULL,
  show_on_home INTEGER NOT NULL DEFAULT 1,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  auto_sync_timeline INTEGER NOT NULL DEFAULT 1,
  auto_organize INTEGER NOT NULL DEFAULT 1,
  fields_json TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS library_views (
  id TEXT PRIMARY KEY NOT NULL,
  library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  view_type TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_library_views_library
  ON library_views(library_id, sort_order ASC);

CREATE TABLE IF NOT EXISTS library_relations (
  id TEXT PRIMARY KEY NOT NULL,
  source_library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  target_library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  field_key TEXT NOT NULL,
  relation_kind TEXT NOT NULL DEFAULT 'reference',
  allow_multiple INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  UNIQUE(source_library_id, field_key)
);

CREATE INDEX IF NOT EXISTS idx_library_relations_source
  ON library_relations(source_library_id);

CREATE INDEX IF NOT EXISTS idx_library_relations_target
  ON library_relations(target_library_id);

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY NOT NULL,
  library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  title_summary TEXT NOT NULL DEFAULT '',
  search_text TEXT NOT NULL DEFAULT '',
  data_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entries_library_created
  ON entries(library_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_entries_library_updated
  ON entries(library_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_entries_search
  ON entries(search_text);

CREATE TABLE IF NOT EXISTS entry_relations (
  id TEXT PRIMARY KEY NOT NULL,
  source_entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  target_entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  source_library_id TEXT NOT NULL,
  field_key TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE(source_entry_id, target_entry_id, field_key)
);

CREATE INDEX IF NOT EXISTS idx_relations_source
  ON entry_relations(source_entry_id, field_key);

CREATE INDEX IF NOT EXISTS idx_relations_target
  ON entry_relations(target_entry_id);

CREATE TABLE IF NOT EXISTS dashboard_widgets (
  id TEXT PRIMARY KEY NOT NULL,
  library_slug TEXT,
  title TEXT NOT NULL,
  subtitle TEXT,
  chart_type TEXT NOT NULL,
  readonly_sql TEXT NOT NULL,
  x_key TEXT,
  y_key TEXT NOT NULL,
  unit_prefix TEXT,
  unit_suffix TEXT,
  accent_tone TEXT NOT NULL DEFAULT 'teal',
  pinned_overview INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_snapshots (
  id TEXT PRIMARY KEY NOT NULL,
  action_summary TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  undone INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS timeline_posts (
  id TEXT PRIMARY KEY NOT NULL,
  occurred_date TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  raw_input TEXT NOT NULL DEFAULT '',
  narrative TEXT NOT NULL DEFAULT '',
  images_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'organized',
  source TEXT NOT NULL DEFAULT 'timeline',
  error_message TEXT DEFAULT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_timeline_posts_occurred
  ON timeline_posts(occurred_date DESC, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_timeline_posts_status
  ON timeline_posts(status);

CREATE TABLE IF NOT EXISTS timeline_entry_links (
  id TEXT PRIMARY KEY NOT NULL,
  post_id TEXT NOT NULL REFERENCES timeline_posts(id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  link_role TEXT NOT NULL DEFAULT 'created',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE(post_id, entry_id)
);

CREATE INDEX IF NOT EXISTS idx_timeline_links_post
  ON timeline_entry_links(post_id, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_timeline_links_entry
  ON timeline_entry_links(entry_id);

CREATE TABLE IF NOT EXISTS reminder_rules (
  id TEXT PRIMARY KEY NOT NULL,
  library_id TEXT DEFAULT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  schedule_type TEXT NOT NULL DEFAULT 'daily',
  weekdays_json TEXT NOT NULL DEFAULT '[]',
  time_hhmm TEXT NOT NULL DEFAULT '21:00',
  mode TEXT NOT NULL DEFAULT 'local_habit',
  period TEXT NOT NULL DEFAULT 'day',
  metric_type TEXT NOT NULL DEFAULT 'count',
  metric_field_key TEXT DEFAULT NULL,
  date_field_key TEXT DEFAULT NULL,
  target_value REAL NOT NULL DEFAULT 1,
  check_prompt TEXT NOT NULL DEFAULT '',
  remind_text TEXT NOT NULL DEFAULT '',
  state_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reminder_rules_library
  ON reminder_rules(library_id, sort_order ASC);
`;

export function ensureTimelineSqlView(driver: SyncSqlDriver): void {
  driver.execSync(TIMELINE_VIEW_SQL);
}

/**
 * 初始化核心 SQLite 表结构、平滑补齐新增列、更新逻辑视图并返回迁移前的 schema 版本号
 */
export function initCoreSchema(driver: SyncSqlDriver): number {
  let previousVersion = 0;
  driver.withTransactionSync(() => {
    const row = driver.getFirstSync<{ user_version: number }>('PRAGMA user_version');
    previousVersion = Number(row?.user_version ?? 0);

    driver.execSync(CORE_SCHEMA_SQL);

    // 针对已初始化的 v2 本地数据库平滑补齐 ai_prompt 与 auto_organize 列
    const libCols = driver.getAllSync<{ name: string }>('PRAGMA table_info(libraries)');
    const colNames = new Set(libCols.map((c) => c.name));
    if (!colNames.has('ai_prompt')) {
      driver.execSync("ALTER TABLE libraries ADD COLUMN ai_prompt TEXT NOT NULL DEFAULT '';");
    }
    if (!colNames.has('auto_organize')) {
      driver.execSync('ALTER TABLE libraries ADD COLUMN auto_organize INTEGER NOT NULL DEFAULT 1;');
    }

    ensureTimelineSqlView(driver);

    if (previousVersion < LATEST_SCHEMA_VERSION) {
      driver.execSync(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION};`);
    }
  });
  return previousVersion;
}
