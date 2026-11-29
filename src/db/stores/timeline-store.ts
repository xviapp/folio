import { createId } from '@/engine/id';
import { formatLocalDate } from '@/engine/date';
import { buildEntryKeySummary } from '@/engine/timeline-narrative';
import type {
  CreateTimelinePostInput,
  HydratedTimelineLink,
  LibraryRecord,
  ListTimelinePostsOptions,
  RawTimelineLinkRow,
  RawTimelinePostRow,
  TimelineLinkRole,
  TimelinePostRecord,
  TimelinePostSource,
  TimelinePostStatus,
  TimelineSummaryStats,
  UpdateTimelinePostPatch,
} from '../models';
import {
  escapeLikePattern,
  extractRelativeImagePaths,
  type SqlParam,
  type SyncSqlDriver,
} from '../types';
import type { LibrariesStore } from './libraries-store';

const LINK_QUERY_CHUNK_SIZE = 400;

function parseImagesJson(raw: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean);
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

function parseEntryDataJson(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

function normalizePostStatus(raw: unknown): TimelinePostStatus {
  if (raw === 'pending' || raw === 'processing' || raw === 'organized' || raw === 'failed') {
    return raw;
  }
  return 'organized';
}

function normalizePostSource(raw: unknown): TimelinePostSource {
  return raw === 'topic_sync' ? 'topic_sync' : 'timeline';
}

function normalizeLinkRole(raw: unknown): TimelineLinkRole {
  return raw === 'created' ? 'created' : 'referenced';
}

export class TimelineStore {
  constructor(
    private driver: SyncSqlDriver,
    private libraries: LibrariesStore
  ) {}

  private loadLinksByPostId(
    postIds: string[],
    libsById: Map<string, LibraryRecord>
  ): Map<string, HydratedTimelineLink[]> {
    const linksByPostId = new Map<string, HydratedTimelineLink[]>();
    if (postIds.length === 0) return linksByPostId;

    for (let i = 0; i < postIds.length; i += LINK_QUERY_CHUNK_SIZE) {
      const chunk = postIds.slice(i, i + LINK_QUERY_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = this.driver.getAllSync<RawTimelineLinkRow>(
        `SELECT
           l.id,
           l.post_id,
           l.entry_id,
           l.link_role,
           l.sort_order,
           l.created_at,
           e.title_summary,
           e.library_id,
           e.data_json
         FROM timeline_entry_links l
         JOIN entries e ON e.id = l.entry_id
         WHERE l.post_id IN (${placeholders})
         ORDER BY l.sort_order ASC, l.created_at ASC`,
        chunk
      );

      for (const r of rows) {
        const lib = libsById.get(r.library_id);
        if (!lib) continue;
        const rawData = parseEntryDataJson(r.data_json);
        const link: HydratedTimelineLink = {
          id: r.id,
          postId: r.post_id,
          entryId: r.entry_id,
          linkRole: normalizeLinkRole(r.link_role),
          sortOrder: Number(r.sort_order ?? 0),
          createdAt: Number(r.created_at ?? 0),
          entryTitle: r.title_summary,
          libraryId: lib.id,
          librarySlug: lib.slug,
          libraryName: lib.name,
          libraryIcon: lib.icon,
          libraryColor: lib.color,
          keySummary: buildEntryKeySummary(lib, rawData),
        };
        let list = linksByPostId.get(r.post_id);
        if (!list) {
          list = [];
          linksByPostId.set(r.post_id, list);
        }
        list.push(link);
      }
    }

    return linksByPostId;
  }

  private hydrateRows(rows: RawTimelinePostRow[]): TimelinePostRecord[] {
    if (rows.length === 0) return [];
    const { byId } = this.libraries.ensureCache();
    const linksByPostId = this.loadLinksByPostId(
      rows.map((r) => r.id),
      byId
    );

    return rows.map((r) => ({
      id: r.id,
      occurredDate: r.occurred_date,
      occurredAt: Number(r.occurred_at ?? r.created_at),
      rawInput: r.raw_input ?? '',
      narrative: r.narrative ?? '',
      images: parseImagesJson(r.images_json),
      status: normalizePostStatus(r.status),
      source: normalizePostSource(r.source),
      errorMessage: r.error_message ?? null,
      links: linksByPostId.get(r.id) ?? [],
      createdAt: Number(r.created_at ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    }));
  }

  listTimelinePosts(options?: ListTimelinePostsOptions): TimelinePostRecord[] {
    const conditions: string[] = [];
    const params: SqlParam[] = [];

    const trimmedDate = options?.occurredDate?.trim();
    if (trimmedDate) {
      conditions.push('p.occurred_date = ?');
      params.push(trimmedDate);
    }

    if (options?.status) {
      conditions.push('p.status = ?');
      params.push(options.status);
    }

    if (options?.librarySlug) {
      const lib = this.libraries.getLibraryBySlug(options.librarySlug);
      if (!lib) return [];
      const childLibs = this.libraries.listChildLibraries(lib.slug, { enabledOnly: true });
      const matchedLibIds = Array.from(new Set([lib.id, ...childLibs.map((c) => c.id)]));
      const placeholders = matchedLibIds.map(() => '?').join(', ');
      conditions.push(
        `EXISTS (
           SELECT 1
           FROM timeline_entry_links tel
           JOIN entries e ON e.id = tel.entry_id
           WHERE tel.post_id = p.id AND e.library_id IN (${placeholders})
         )`
      );
      params.push(...matchedLibIds);
    }

    const trimmedQuery = options?.searchQuery?.trim();
    if (trimmedQuery) {
      const pattern = `%${escapeLikePattern(trimmedQuery.toLowerCase())}%`;
      conditions.push(
        `(LOWER(p.narrative) LIKE ? ESCAPE '\\'
          OR LOWER(p.raw_input) LIKE ? ESCAPE '\\'
          OR EXISTS (
            SELECT 1
            FROM timeline_entry_links tel
            JOIN entries e ON e.id = tel.entry_id
            WHERE tel.post_id = p.id AND e.search_text LIKE ? ESCAPE '\\'
          ))`
      );
      params.push(pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    let limitClause = '';
    if (options?.limit !== undefined) {
      const limit = Math.max(0, Math.floor(options.limit));
      limitClause = 'LIMIT ?';
      params.push(limit);
      if (options.offset !== undefined && options.offset > 0) {
        limitClause += ' OFFSET ?';
        params.push(Math.floor(options.offset));
      }
    } else if (options?.offset !== undefined && options.offset > 0) {
      limitClause = 'LIMIT -1 OFFSET ?';
      params.push(Math.floor(options.offset));
    }

    const rows = this.driver.getAllSync<RawTimelinePostRow>(
      `SELECT
         p.id,
         p.occurred_date,
         p.occurred_at,
         p.raw_input,
         p.narrative,
         p.images_json,
         p.status,
         p.source,
         p.error_message,
         p.created_at,
         p.updated_at
       FROM timeline_posts p
       ${whereClause}
       ORDER BY p.occurred_date DESC, p.occurred_at DESC, p.created_at DESC
       ${limitClause}`,
      params
    );

    return this.hydrateRows(rows);
  }

  getTimelinePostById(postId: string): TimelinePostRecord | null {
    const row = this.driver.getFirstSync<RawTimelinePostRow>(
      `SELECT
         id,
         occurred_date,
         occurred_at,
         raw_input,
         narrative,
         images_json,
         status,
         source,
         error_message,
         created_at,
         updated_at
       FROM timeline_posts
       WHERE id = ?`,
      [postId]
    );
    if (!row) return null;
    return this.hydrateRows([row])[0] ?? null;
  }

  listTimelinePostsForEntry(entryId: string): TimelinePostRecord[] {
    const rows = this.driver.getAllSync<RawTimelinePostRow>(
      `SELECT
         p.id,
         p.occurred_date,
         p.occurred_at,
         p.raw_input,
         p.narrative,
         p.images_json,
         p.status,
         p.source,
         p.error_message,
         p.created_at,
         p.updated_at
       FROM timeline_posts p
       JOIN timeline_entry_links tel ON tel.post_id = p.id
       WHERE tel.entry_id = ?
       ORDER BY p.occurred_date DESC, p.occurred_at DESC, p.created_at DESC`,
      [entryId]
    );
    return this.hydrateRows(rows);
  }

  getTimelineSummaryStats(todayDate = formatLocalDate()): TimelineSummaryStats {
    const row = this.driver.getFirstSync<{
      total_count: number;
      today_count: number;
      pending_count: number;
      failed_count: number;
    }>(
      `SELECT
         COUNT(*) AS total_count,
         COALESCE(SUM(CASE WHEN occurred_date = ? THEN 1 ELSE 0 END), 0) AS today_count,
         COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_count,
         COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_count
       FROM timeline_posts`,
      [todayDate]
    );
    return {
      totalCount: Number(row?.total_count ?? 0),
      todayCount: Number(row?.today_count ?? 0),
      pendingCount: Number(row?.pending_count ?? 0),
      failedCount: Number(row?.failed_count ?? 0),
    };
  }

  /**
   * 统计每日日常记录数（借助 idx_timeline_posts_occurred 覆盖索引扫描），
   * 可按 YYYY-MM 月份前缀范围查询，供日历选择器高亮有记录的日期。
   */
  listTimelineDateCounts(monthPrefix?: string): Map<string, number> {
    const trimmedPrefix = monthPrefix?.trim();
    const rows = trimmedPrefix
      ? this.driver.getAllSync<{ occurred_date: string; cnt: number }>(
          `SELECT occurred_date, COUNT(*) AS cnt
           FROM timeline_posts
           WHERE occurred_date >= ? AND occurred_date <= ?
           GROUP BY occurred_date
           ORDER BY occurred_date DESC`,
          [`${trimmedPrefix}-01`, `${trimmedPrefix}-31`]
        )
      : this.driver.getAllSync<{ occurred_date: string; cnt: number }>(
          `SELECT occurred_date, COUNT(*) AS cnt
           FROM timeline_posts
           GROUP BY occurred_date
           ORDER BY occurred_date DESC`
        );

    const result = new Map<string, number>();
    for (const r of rows) {
      if (r.occurred_date) {
        result.set(r.occurred_date, Number(r.cnt ?? 0));
      }
    }
    return result;
  }

  /**
   * 查询仅关联指定单条目的 topic_sync 时间线动态 ID（供 updateEntry 同步刷新动态内容）
   */
  listExclusiveTopicSyncPostIdsForEntryInternal(entryId: string): string[] {
    const rows = this.driver.getAllSync<{ id: string }>(
      `SELECT p.id
       FROM timeline_posts p
       JOIN timeline_entry_links tel ON tel.post_id = p.id
       WHERE p.source = 'topic_sync'
         AND tel.entry_id = ?
         AND NOT EXISTS (
           SELECT 1
           FROM timeline_entry_links other
           WHERE other.post_id = p.id AND other.entry_id != ?
         )`,
      [entryId, entryId]
    );
    return rows.map((r) => r.id);
  }

  /**
   * 清理已无任何关联条目的孤儿 topic_sync 时间线动态，返回被删原始行供撤销快照还原
   */
  deleteOrphanedTopicSyncPostsInternal(
    candidatePostIds: readonly string[]
  ): Array<Record<string, unknown>> {
    const uniqueIds = Array.from(new Set(candidatePostIds.filter(Boolean)));
    if (uniqueIds.length === 0) return [];

    const deletedPosts: Array<Record<string, unknown>> = [];
    for (let i = 0; i < uniqueIds.length; i += LINK_QUERY_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + LINK_QUERY_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const orphans = this.driver.getAllSync<Record<string, unknown>>(
        `SELECT p.*
         FROM timeline_posts p
         WHERE p.id IN (${placeholders})
           AND p.source = 'topic_sync'
           AND NOT EXISTS (
             SELECT 1 FROM timeline_entry_links tel WHERE tel.post_id = p.id
           )`,
        chunk
      );
      for (const postRow of orphans) {
        this.driver.runSync('DELETE FROM timeline_posts WHERE id = ?', [String(postRow.id)]);
        deletedPosts.push(postRow);
      }
    }
    return deletedPosts;
  }

  createTimelinePostInternal(
    input: CreateTimelinePostInput,
    customTimestamps?: { createdAt?: number; updatedAt?: number }
  ): string {
    const now = customTimestamps?.createdAt ?? Date.now();
    const updatedAt = customTimestamps?.updatedAt ?? now;
    const occurredAt = input.occurredAt ?? now;
    const occurredDate = input.occurredDate?.trim() || formatLocalDate(occurredAt);
    const rawInput = input.rawInput ?? '';
    const narrative = input.narrative !== undefined ? input.narrative : rawInput;
    const images = Array.isArray(input.images)
      ? input.images.map((s) => String(s ?? '').trim()).filter(Boolean)
      : [];
    const status: TimelinePostStatus = input.status ?? 'organized';
    const source: TimelinePostSource = input.source ?? 'timeline';
    const id = createId('post');

    this.driver.runSync(
      `INSERT INTO timeline_posts (
         id, occurred_date, occurred_at, raw_input, narrative, images_json, status, source, error_message, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [
        id,
        occurredDate,
        occurredAt,
        rawInput,
        narrative,
        JSON.stringify(images),
        status,
        source,
        now,
        updatedAt,
      ]
    );

    return id;
  }

  updateTimelinePostInternal(postId: string, patch: UpdateTimelinePostPatch): void {
    const existing = this.driver.getFirstSync<RawTimelinePostRow>(
      'SELECT * FROM timeline_posts WHERE id = ?',
      [postId]
    );
    if (!existing) {
      throw new Error('日常记录不存在');
    }

    const nextNarrative = patch.narrative !== undefined ? patch.narrative : existing.narrative;
    const nextRawInput = patch.rawInput !== undefined ? patch.rawInput : existing.raw_input;
    const nextOccurredDate =
      patch.occurredDate !== undefined && patch.occurredDate.trim()
        ? patch.occurredDate.trim()
        : existing.occurred_date;
    const nextOccurredAt =
      patch.occurredAt !== undefined ? patch.occurredAt : existing.occurred_at;
    const nextImagesJson =
      patch.images !== undefined
        ? JSON.stringify(patch.images.map((s) => String(s ?? '').trim()).filter(Boolean))
        : existing.images_json;
    const nextStatus = patch.status !== undefined ? patch.status : existing.status;
    const nextErrorMessage =
      patch.errorMessage !== undefined ? patch.errorMessage : existing.error_message;

    this.driver.runSync(
      `UPDATE timeline_posts
       SET occurred_date = ?, occurred_at = ?, raw_input = ?, narrative = ?, images_json = ?, status = ?, error_message = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextOccurredDate,
        nextOccurredAt,
        nextRawInput,
        nextNarrative,
        nextImagesJson,
        nextStatus,
        nextErrorMessage,
        Date.now(),
        postId,
      ]
    );
  }

  /**
   * 建立日常动态与专题条目之间的关联（默认 linkRole 为 'referenced'，避免删除动态时误删已有专题条目）
   */
  linkEntryToTimelinePostInternal(
    postId: string,
    entryId: string,
    linkRole: TimelineLinkRole = 'referenced',
    sortOrder?: number
  ): void {
    const postRow = this.driver.getFirstSync<{ id: string }>(
      'SELECT id FROM timeline_posts WHERE id = ?',
      [postId]
    );
    if (!postRow) {
      throw new Error('日常记录不存在');
    }
    const entryRow = this.driver.getFirstSync<{ id: string }>(
      'SELECT id FROM entries WHERE id = ?',
      [entryId]
    );
    if (!entryRow) {
      throw new Error('关联的专题记录不存在');
    }

    const existing = this.driver.getFirstSync<{ id: string; link_role: TimelineLinkRole }>(
      'SELECT id, link_role FROM timeline_entry_links WHERE post_id = ? AND entry_id = ?',
      [postId, entryId]
    );
    if (existing) {
      if (existing.link_role !== linkRole) {
        this.driver.runSync('UPDATE timeline_entry_links SET link_role = ? WHERE id = ?', [
          linkRole,
          existing.id,
        ]);
      }
      return;
    }

    let resolvedOrder = sortOrder;
    if (resolvedOrder === undefined) {
      const maxRow = this.driver.getFirstSync<{ max_order: number | null }>(
        'SELECT MAX(sort_order) AS max_order FROM timeline_entry_links WHERE post_id = ?',
        [postId]
      );
      resolvedOrder = (maxRow?.max_order ?? -1) + 1;
    }

    this.driver.runSync(
      `INSERT INTO timeline_entry_links (id, post_id, entry_id, link_role, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [createId('tlk'), postId, entryId, linkRole, resolvedOrder, Date.now()]
    );
  }

  unlinkEntryFromTimelinePostInternal(postId: string, entryId: string): void {
    this.driver.runSync(
      'DELETE FROM timeline_entry_links WHERE post_id = ? AND entry_id = ?',
      [postId, entryId]
    );
  }

  collectReferencedImagePaths(): Set<string> {
    const refs = new Set<string>();
    const rows = this.driver.getAllSync<{ images_json: string }>(
      "SELECT images_json FROM timeline_posts WHERE images_json LIKE '%images/img_%'"
    );
    for (const r of rows) {
      for (const m of extractRelativeImagePaths(r.images_json)) {
        refs.add(m);
      }
    }
    return refs;
  }

  insertRawTimelinePost(p: Record<string, unknown>): void {
    const id = String(p.id);
    const createdAt = Number(p.created_at ?? Date.now());
    const occurredAt = Number(p.occurred_at ?? createdAt);
    const occurredDate = String(p.occurred_date ?? formatLocalDate(occurredAt));
    const rawInput = String(p.raw_input ?? '');
    const narrative = String(p.narrative ?? '');
    const imagesJson = String(p.images_json ?? '[]');
    const status = normalizePostStatus(p.status);
    const source = normalizePostSource(p.source);
    const errorMessage =
      p.error_message === null || p.error_message === undefined ? null : String(p.error_message);
    const updatedAt = Number(p.updated_at ?? createdAt);

    // 避免 INSERT OR REPLACE 在外键开启时触发 DELETE -> ON DELETE CASCADE 误清链接
    const existing = this.driver.getFirstSync<{ id: string }>(
      'SELECT id FROM timeline_posts WHERE id = ?',
      [id]
    );
    if (existing) {
      this.driver.runSync(
        `UPDATE timeline_posts
         SET occurred_date = ?, occurred_at = ?, raw_input = ?, narrative = ?, images_json = ?, status = ?, source = ?, error_message = ?, created_at = ?, updated_at = ?
         WHERE id = ?`,
        [
          occurredDate,
          occurredAt,
          rawInput,
          narrative,
          imagesJson,
          status,
          source,
          errorMessage,
          createdAt,
          updatedAt,
          id,
        ]
      );
      return;
    }

    this.driver.runSync(
      `INSERT INTO timeline_posts (
         id, occurred_date, occurred_at, raw_input, narrative, images_json, status, source, error_message, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        occurredDate,
        occurredAt,
        rawInput,
        narrative,
        imagesJson,
        status,
        source,
        errorMessage,
        createdAt,
        updatedAt,
      ]
    );
  }

  insertRawTimelineLinkIfValid(link: Record<string, unknown>): boolean {
    const postId = String(link.post_id ?? '');
    const entryId = String(link.entry_id ?? '');
    if (!postId || !entryId) return false;

    const postExists = this.driver.getFirstSync<{ id: string }>(
      'SELECT id FROM timeline_posts WHERE id = ?',
      [postId]
    );
    if (!postExists) return false;

    const entryExists = this.driver.getFirstSync<{ id: string }>(
      'SELECT id FROM entries WHERE id = ?',
      [entryId]
    );
    if (!entryExists) return false;

    this.driver.runSync(
      `INSERT OR IGNORE INTO timeline_entry_links (id, post_id, entry_id, link_role, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        String(link.id ?? createId('tlk')),
        postId,
        entryId,
        normalizeLinkRole(link.link_role),
        Number(link.sort_order ?? 0),
        Number(link.created_at ?? Date.now()),
      ]
    );
    return true;
  }
}
