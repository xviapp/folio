import { ensureTimelineSqlView } from '../migrations';
import type { FullBackupBundle } from '../models';
import type { SyncSqlDriver } from '../types';
import { dropLibrarySqlView } from '../view-compiler';
import type { EntriesStore } from './entries-store';
import type { LibrariesStore } from './libraries-store';
import type { RemindersStore } from './reminders-store';
import type { TimelineStore } from './timeline-store';
import type { WidgetsStore } from './widgets-store';

function sanitizeReminderRuleForExport(row: Record<string, unknown>): Record<string, unknown> {
  if (typeof row.state_json !== 'string') return row;
  try {
    const parsed = JSON.parse(row.state_json) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || !('scheduledNotifications' in parsed)) {
      return row;
    }
    const next = { ...parsed };
    delete next.scheduledNotifications;
    return { ...row, state_json: JSON.stringify(next) };
  } catch {
    return row;
  }
}

export function exportBackupBundleFromDriver(driver: SyncSqlDriver): FullBackupBundle {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    libraries: driver.getAllSync('SELECT * FROM libraries ORDER BY sort_order ASC'),
    libraryViews: driver.getAllSync(
      'SELECT * FROM library_views ORDER BY library_id ASC, sort_order ASC'
    ),
    entries: driver.getAllSync('SELECT * FROM entries ORDER BY created_at ASC'),
    widgets: driver.getAllSync('SELECT * FROM dashboard_widgets ORDER BY sort_order ASC'),
    timelinePosts: driver.getAllSync(
      'SELECT * FROM timeline_posts ORDER BY occurred_date DESC, occurred_at DESC, created_at DESC'
    ),
    timelineEntryLinks: driver.getAllSync(
      'SELECT * FROM timeline_entry_links ORDER BY post_id ASC, sort_order ASC, created_at ASC'
    ),
    reminderRules: driver
      .getAllSync<Record<string, unknown>>(
        'SELECT * FROM reminder_rules ORDER BY sort_order ASC, created_at ASC'
      )
      .map(sanitizeReminderRuleForExport),
  };
}

export function importBackupBundleInternal(
  driver: SyncSqlDriver,
  libraries: LibrariesStore,
  entries: EntriesStore,
  widgets: WidgetsStore,
  timeline: TimelineStore,
  reminders: RemindersStore,
  bundle: FullBackupBundle
): void {
  if (
    bundle.version !== 2 ||
    !Array.isArray(bundle.libraries) ||
    !Array.isArray(bundle.libraryViews) ||
    !Array.isArray(bundle.entries) ||
    !Array.isArray(bundle.widgets) ||
    !Array.isArray(bundle.timelinePosts) ||
    !Array.isArray(bundle.timelineEntryLinks)
  ) {
    throw new Error('备份文件格式不受支持（仅支持 v2 版本备份）');
  }

  const oldLibs = driver.getAllSync<{ slug: string }>('SELECT slug FROM libraries');
  for (const l of oldLibs) {
    dropLibrarySqlView(driver, l.slug);
  }

  driver.execSync('DELETE FROM timeline_entry_links;');
  driver.execSync('DELETE FROM timeline_posts;');
  driver.execSync('DELETE FROM entry_relations;');
  driver.execSync('DELETE FROM entries;');
  driver.execSync('DELETE FROM reminder_rules;');
  driver.execSync('DELETE FROM library_views;');
  driver.execSync('DELETE FROM library_relations;');
  driver.execSync('DELETE FROM dashboard_widgets;');
  driver.execSync('DELETE FROM libraries;');
  // 全量导入新备份时清空导入前的撤销历史，避免跨备份误操作
  driver.execSync('DELETE FROM ai_snapshots;');

  for (const l of bundle.libraries) {
    libraries.insertRawLibrary(l);
  }

  for (const lv of bundle.libraryViews) {
    libraries.insertRawLibraryView(lv);
  }

  for (const e of bundle.entries) {
    entries.insertRawEntry(e);
  }

  for (const w of bundle.widgets) {
    widgets.insertRawWidget(w);
  }

  for (const p of bundle.timelinePosts) {
    timeline.insertRawTimelinePost(p);
  }

  for (const link of bundle.timelineEntryLinks) {
    timeline.insertRawTimelineLinkIfValid(link);
  }

  if (Array.isArray(bundle.reminderRules)) {
    for (const r of bundle.reminderRules) {
      reminders.insertRawReminderRule(r, { stripScheduledNotifications: true });
    }
  }

  libraries.syncAllLibraryRelations();
  libraries.ensureViewsCompiled();
  ensureTimelineSqlView(driver);
  libraries.invalidateCache();

  // 按分类字段定义由 entries.data_json 统一重建 entry_relations 索引，确保字段值与索引严格一致
  for (const lib of libraries.listLibraries()) {
    entries.syncLibraryEntryRelationsInternal(lib.id);
  }
}
