import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { initCoreSchema, LATEST_SCHEMA_VERSION } from '../src/db/migrations';
import { OmniRepository, type FullBackupBundle } from '../src/db/repository';
import { sanitizeReadOnlySql, type SqlParam, type SyncSqlDriver } from '../src/db/types';
import { compileLibrarySqlView, dropLibrarySqlView } from '../src/db/view-compiler';
import {
  buildEntryKeySummary,
  buildLocalTimelineNarrative,
  extractEntryOccurredDate,
} from '../src/engine/timeline-narrative';

function createNodeSqliteDriver(): { driver: SyncSqlDriver; db: DatabaseSync } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  let inTx = false;

  const driver: SyncSqlDriver = {
    execSync(sql: string) {
      db.exec(sql);
    },
    runSync(sql: string, params: SqlParam[] = []) {
      db.prepare(sql).run(...params);
    },
    getAllSync<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): T[] {
      return db.prepare(sql).all(...params) as unknown as T[];
    },
    getFirstSync<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): T | null {
      const row = db.prepare(sql).get(...params) as unknown as T | undefined;
      return row ?? null;
    },
    withTransactionSync<T>(fn: () => T): T {
      const outer = inTx;
      if (!outer) {
        db.exec('BEGIN TRANSACTION;');
        inTx = true;
      }
      try {
        const res = fn();
        if (!outer) {
          db.exec('COMMIT;');
          inTx = false;
        }
        return res;
      } catch (err) {
        if (!outer) {
          db.exec('ROLLBACK;');
          inTx = false;
        }
        throw err;
      }
    },
    queryReadOnlySync<T = Record<string, unknown>>(sql: string): T[] {
      const safe = sanitizeReadOnlySql(sql);
      db.exec('PRAGMA query_only = ON;');
      try {
        return db.prepare(safe).all() as unknown as T[];
      } finally {
        db.exec('PRAGMA query_only = OFF;');
      }
    },
  };

  return { driver, db };
}

function createSeededRepo() {
  const ctx = createNodeSqliteDriver();
  const repo = new OmniRepository(ctx.driver);
  repo.seedIfEmpty();
  return { repo, ...ctx };
}

describe('1. Schema v1 -> v2 migration, idempotency, cascades & v_timeline view', () => {
  it('migrates an existing v1 database idempotently without injecting seed data into empty DBs', () => {
    const { driver } = createNodeSqliteDriver();

    // Simulate legacy v1 schema without is_enabled, auto_sync_timeline, timeline_posts, timeline_entry_links
    driver.execSync(`
      CREATE TABLE libraries (
        id TEXT PRIMARY KEY NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        icon TEXT NOT NULL DEFAULT '📦',
        color TEXT NOT NULL DEFAULT 'teal',
        parent_slug TEXT DEFAULT NULL,
        show_on_home INTEGER NOT NULL DEFAULT 1,
        fields_json TEXT NOT NULL,
        views_json TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE library_views (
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
      CREATE TABLE library_relations (
        id TEXT PRIMARY KEY NOT NULL,
        source_library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
        target_library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
        field_key TEXT NOT NULL,
        relation_kind TEXT NOT NULL DEFAULT 'reference',
        allow_multiple INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        UNIQUE(source_library_id, field_key)
      );
      CREATE TABLE entries (
        id TEXT PRIMARY KEY NOT NULL,
        library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
        title_summary TEXT NOT NULL DEFAULT '',
        search_text TEXT NOT NULL DEFAULT '',
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE entry_relations (
        id TEXT PRIMARY KEY NOT NULL,
        source_entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        target_entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        source_library_id TEXT NOT NULL,
        field_key TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        UNIQUE(source_entry_id, target_entry_id, field_key)
      );
      CREATE TABLE dashboard_widgets (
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
      CREATE TABLE ai_snapshots (
        id TEXT PRIMARY KEY NOT NULL,
        action_summary TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        undone INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      PRAGMA user_version = 1;
    `);

    const fieldsJson = JSON.stringify([{ key: 'title', label: '标题', type: 'text', required: true }]);
    const viewsJson = JSON.stringify({
      card: { titleFieldKey: 'title', footerMetricKeys: [], sortDir: 'desc', highlightRules: [] },
    });
    driver.runSync(
      `INSERT INTO libraries (id, slug, name, description, icon, color, parent_slug, show_on_home, fields_json, views_json, sort_order, created_at, updated_at)
       VALUES ('lib_legacy', 'legacy_notes', '旧版笔记', '', '🗒️', 'teal', NULL, 1, ?, ?, 0, 1000, 1000)`,
      [fieldsJson, viewsJson]
    );
    driver.runSync(
      `INSERT INTO entries (id, library_id, title_summary, search_text, data_json, created_at, updated_at)
       VALUES ('ent_legacy_1', 'lib_legacy', '旧记录', '旧记录', '{"title":"旧记录"}', 1000, 1000)`
    );

    const repo1 = new OmniRepository(driver);
    const ver = driver.getFirstSync<{ user_version: number }>('PRAGMA user_version');
    assert.equal(ver?.user_version, LATEST_SCHEMA_VERSION);
    assert.equal(LATEST_SCHEMA_VERSION, 2);

    const libs = repo1.listLibraries();
    assert.equal(libs.length, 1, 'Migration must not seed extra libraries into existing DB');
    assert.equal(libs[0].slug, 'legacy_notes');
    assert.equal(libs[0].isEnabled, true, 'Migrated v1 libraries must default isEnabled=true');
    assert.equal(libs[0].autoSyncTimeline, true, 'Migrated v1 libraries must default autoSyncTimeline=true');
    assert.equal(repo1.listHydratedEntries('legacy_notes').length, 1);

    // Re-running initCoreSchema and constructing OmniRepository again must be fully idempotent
    initCoreSchema(driver);
    const repo2 = new OmniRepository(driver);
    assert.equal(repo2.listLibraries().length, 1);

    // v_timeline must be queryable via read-only SQL sandbox with exact columns
    const vCols = driver
      .getAllSync<{ name: string }>('PRAGMA table_info(v_timeline)')
      .map((c) => c.name);
    assert.deepEqual(vCols, [
      '_id',
      'occurred_date',
      'occurred_at',
      'narrative',
      'raw_input',
      'status',
      'source',
      'created_at',
      'updated_at',
    ]);
    assert.deepEqual(repo2.executeReadOnlyQuery('SELECT * FROM v_timeline'), []);

    // Empty test DB remains empty until seedIfEmpty() is explicitly called
    const emptyCtx = createNodeSqliteDriver();
    const emptyRepo = new OmniRepository(emptyCtx.driver);
    assert.equal(emptyRepo.listLibraries().length, 0);
    assert.equal(emptyRepo.listTimelinePosts().length, 0);
  });

  it('enforces ON DELETE CASCADE on timeline_entry_links from both timeline_posts and entries', () => {
    const { repo, driver } = createSeededRepo();
    const entryId = repo.createEntry(
      'daily_bills',
      { title: '级联测试账单', amount: 15, category: '餐饮美食', spent_at: '2026-11-28' },
      { skipTimelineSync: true }
    );
    const postId = repo.createTimelinePost({
      rawInput: '级联测试动态',
      occurredDate: '2026-11-28',
    });
    repo.linkEntryToTimelinePost(postId, entryId, 'referenced');

    const countLinks = () =>
      driver.getFirstSync<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM timeline_entry_links WHERE post_id = ? AND entry_id = ?',
        [postId, entryId]
      )?.cnt ?? 0;

    assert.equal(countLinks(), 1);
    driver.runSync('DELETE FROM entries WHERE id = ?', [entryId]);
    assert.equal(countLinks(), 0, 'Deleting entry must cascade-delete timeline_entry_links');

    const entry2 = repo.createEntry(
      'daily_bills',
      { title: '级联测试账单2', amount: 25, category: '餐饮美食', spent_at: '2026-11-28' },
      { skipTimelineSync: true }
    );
    repo.linkEntryToTimelinePost(postId, entry2, 'created');
    driver.runSync('DELETE FROM timeline_posts WHERE id = ?', [postId]);
    const remainingForPost = driver.getFirstSync<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM timeline_entry_links WHERE post_id = ?',
      [postId]
    )?.cnt;
    assert.equal(remainingForPost, 0, 'Deleting timeline_post must cascade-delete timeline_entry_links');
    assert.ok(repo.getHydratedEntryById(entry2), 'Direct row delete of post does not cascade-delete entry');
  });
});

describe('2. Default daily templates, library preferences & enabledOnly catalog filtering', () => {
  it('seeds diary, enabled daily templates, disabled extension templates, and initial timelinePosts cleanly', () => {
    const { repo } = createSeededRepo();
    const libs = repo.listLibraries();
    const bySlug = new Map(libs.map((l) => [l.slug, l]));

    assert.equal(libs.length, 8);
    // Enabled daily templates
    for (const slug of ['diary', 'my_assets', 'daily_bills', 'books', 'reading_logs']) {
      const lib = bySlug.get(slug);
      assert.ok(lib, `${slug} must be seeded`);
      assert.equal(lib.isEnabled, true, `${slug} must be enabled by default`);
      assert.equal(lib.autoSyncTimeline, true, `${slug} must have autoSyncTimeline=true`);
    }
    // Disabled extension templates
    for (const slug of ['media_vault', 'med_cabinet', 'health_logs']) {
      const lib = bySlug.get(slug);
      assert.ok(lib, `${slug} must be seeded`);
      assert.equal(lib.isEnabled, false, `${slug} must be disabled extension template by default`);
      assert.equal(lib.autoSyncTimeline, true, `${slug} must have autoSyncTimeline=true`);
    }

    // Diary schema specifics
    const diary = bySlug.get('diary')!;
    assert.equal(diary.icon, '✍️');
    assert.equal(diary.name, '日记');
    assert.equal(diary.color, 'emerald');
    const diaryFields = new Map(diary.fields.map((f) => [f.key, f]));
    assert.equal(diaryFields.get('content')?.multiline, true);
    assert.equal(diaryFields.get('content')?.required, true);
    assert.equal(diaryFields.get('diary_date')?.type, 'date');
    assert.equal(diaryFields.get('diary_date')?.required, true);
    assert.deepEqual(
      diaryFields.get('mood')?.options?.map((o) => o.value),
      ['开心', '平静', '充实', '疲惫', '低落', '灵感']
    );
    assert.deepEqual(
      diaryFields.get('weather')?.options?.map((o) => o.value),
      ['晴', '多云', '阴', '雨', '雪']
    );
    assert.equal(diaryFields.get('tags')?.type, 'multi_select');
    assert.equal(diaryFields.get('photo')?.type, 'image');
    assert.deepEqual(
      diary.viewList.map((v) => v.viewType),
      ['card', 'calendar']
    );

    // my_assets status options & photo
    const assets = bySlug.get('my_assets')!;
    assert.equal(assets.icon, '🛍️');
    assert.equal(assets.name, '物品与购物');
    const statusOpts = assets.fields.find((f) => f.key === 'status')?.options?.map((o) => o.value);
    assert.deepEqual(statusOpts, ['想买', '主力服役', '偶尔使用', '吃灰待出', '已出闲置']);
    assert.equal(assets.fields.find((f) => f.key === 'photo')?.type, 'image');

    // daily_bills clarified description
    const bills = bySlug.get('daily_bills')!;
    assert.equal(bills.name, '消费记录');
    assert.ok(bills.description.includes('related_asset'));

    // Seeded timeline posts reference diary, reading_logs + books, bills, assets with 0 duplicate topic_sync
    const posts = repo.listTimelinePosts();
    assert.ok(posts.length >= 5);
    assert.equal(posts.filter((p) => p.source === 'topic_sync').length, 0);
    const linkedSlugs = new Set(posts.flatMap((p) => p.links.map((l) => l.librarySlug)));
    assert.ok(linkedSlugs.has('diary'));
    assert.ok(linkedSlugs.has('reading_logs'));
    assert.ok(linkedSlugs.has('books'));
    assert.ok(linkedSlugs.has('daily_bills'));
    assert.ok(linkedSlugs.has('my_assets'));

    // Catalog enabledOnly filtering & setLibraryPreferences
    assert.equal(repo.getLibraryCatalogItems(false).length, 8);
    assert.equal(repo.getLibraryCatalogItems(false, { enabledOnly: true }).length, 5);

    repo.setLibraryPreferences('media_vault', { isEnabled: true });
    assert.equal(repo.getLibraryBySlug('media_vault')?.isEnabled, true);
    assert.equal(repo.getLibraryCatalogItems(false, { enabledOnly: true }).length, 6);

    repo.setLibraryPreferences('daily_bills', { autoSyncTimeline: false });
    assert.equal(repo.getLibraryBySlug('daily_bills')?.autoSyncTimeline, false);
    assert.equal(repo.getLibraryBySlug('daily_bills')?.isEnabled, true);
  });
});

describe('3. Offline deterministic narrative generator & keySummary', () => {
  it('produces natural Chinese narratives for all built-in templates and custom libraries', () => {
    const { repo } = createSeededRepo();
    const diaryLib = repo.getLibraryBySlug('diary')!;
    const billsLib = repo.getLibraryBySlug('daily_bills')!;
    const assetsLib = repo.getLibraryBySlug('my_assets')!;
    const booksLib = repo.getLibraryBySlug('books')!;
    const rlogsLib = repo.getLibraryBySlug('reading_logs')!;
    const medLib = repo.getLibraryBySlug('med_cabinet')!;

    // 1. Diary preserves content verbatim (including multiline)
    const rawDiary = '第一行随笔。\n第二行保留原始换行和语气！';
    const diaryRes = buildLocalTimelineNarrative(diaryLib, {
      content: rawDiary,
      diary_date: '2026-11-28',
      mood: '开心',
    });
    assert.equal(diaryRes.narrative, rawDiary);
    assert.equal(diaryRes.occurredDate, '2026-11-28');
    assert.equal(buildEntryKeySummary(diaryLib, { mood: '开心', weather: '晴' }), '开心');

    // 2. daily_bills
    const billRes = buildLocalTimelineNarrative(billsLib, {
      title: '午餐',
      amount: 35,
      category: '餐饮美食',
      spent_at: '2026-11-28',
    });
    assert.equal(billRes.narrative, '消费 ¥35 · 午餐（餐饮美食）');
    assert.equal(billRes.occurredDate, '2026-11-28');
    assert.equal(buildEntryKeySummary(billsLib, { amount: 58 }), '¥58');

    // 3. my_assets bought vs wishlist
    const boughtRes = buildLocalTimelineNarrative(assetsLib, {
      item_name: 'MacBook Pro',
      buy_price: 14999,
      buy_date: '2026-11-25',
      status: '主力服役',
    });
    assert.equal(boughtRes.narrative, '入手了「MacBook Pro」（¥14999）');
    assert.equal(boughtRes.occurredDate, '2026-11-25');

    const wishRes = buildLocalTimelineNarrative(assetsLib, {
      item_name: '降噪耳机',
      buy_price: 1899,
      buy_date: '2026-11-28',
      status: '想买',
    });
    assert.ok(wishRes.narrative.includes('将「降噪耳机」加入心愿单'));

    // 4. books
    const bookRes = buildLocalTimelineNarrative(booksLib, {
      book_title: '长安的荔枝',
      status: '在读',
    });
    assert.equal(bookRes.narrative, '将《长安的荔枝》加入了阅读书架');

    // 5. reading_logs with book title, duration, page & note snippet
    const rlogRes = buildLocalTimelineNarrative(
      rlogsLib,
      { read_date: '2026-11-28', duration_min: 40, end_page: 148, note: '岭南荔枝转运方案太精彩' },
      { book: ['长安的荔枝'] }
    );
    assert.ok(rlogRes.narrative.startsWith('阅读《长安的荔枝》40 分钟，读至第 148 页'));
    assert.ok(rlogRes.narrative.includes('岭南荔枝转运方案太精彩'));
    assert.equal(buildEntryKeySummary(rlogsLib, { duration_min: 40, end_page: 148 }), '40分钟 · P148');

    // 6. med_cabinet expiry_date must NOT be treated as occurredDate
    const fallbackTs = new Date(2026, 10, 28, 12, 0, 0).getTime();
    assert.equal(
      extractEntryOccurredDate(
        medLib,
        { med_name: '布洛芬', expiry_date: '2028-05-01' },
        fallbackTs
      ),
      '2026-11-28'
    );

    // 7. Custom library fallback
    repo.upsertLibrary({
      slug: 'coffee_beans',
      name: '咖啡豆志',
      description: '',
      icon: '☕',
      color: 'amber',
      fields: [
        { key: 'bean_name', label: '豆名', type: 'text', required: true },
        { key: 'roast_date', label: '烘焙日期', type: 'date', required: false },
        { key: 'price', label: '价格', type: 'currency', required: false, unit: '元' },
        { key: 'rating', label: '评分', type: 'rating', required: false },
      ],
      views: {
        card: {
          titleFieldKey: 'bean_name',
          footerMetricKeys: ['price', 'rating'],
          sortDir: 'desc',
          highlightRules: [],
        },
      },
    });
    const coffeeLib = repo.getLibraryBySlug('coffee_beans')!;
    const coffeeRes = buildLocalTimelineNarrative(coffeeLib, {
      bean_name: '瑰夏水洗',
      roast_date: '2026-11-20',
      price: 128,
      rating: 5,
    });
    assert.equal(coffeeRes.occurredDate, '2026-11-20');
    assert.ok(coffeeRes.narrative.includes('瑰夏水洗'));
    assert.ok(coffeeRes.narrative.includes('¥128'));
    assert.equal(buildEntryKeySummary(coffeeLib, { price: 128, rating: 5 }), '¥128 · 5★');
  });
});

describe('4. Timeline CRUD, live hydration, search, pagination & image ref tracking', () => {
  it('supports CRUD, search across narrative/raw/linked entries, filtering, live link updates & image refs', () => {
    const { repo } = createSeededRepo();
    const billId = repo.createEntry(
      'daily_bills',
      { title: '100% 现磨燕麦拿铁', amount: 35, category: '餐饮美食', spent_at: '2026-11-28' },
      { skipTimelineSync: true }
    );

    const postId = repo.createTimelinePost({
      rawInput: '早上喝了咖啡',
      images: ['images/img_01TIMELINEPHOTO.jpg'],
      occurredDate: '2026-11-28',
      occurredAt: new Date(2026, 10, 28, 9, 0, 0).getTime(),
      status: 'pending',
    });
    assert.equal(repo.countPendingTimelinePosts(), 1);
    assert.ok(
      repo.collectReferencedImagePaths().has('images/img_01TIMELINEPHOTO.jpg'),
      'Timeline post images must be tracked by collectReferencedImagePaths'
    );

    repo.updateTimelinePost(postId, {
      status: 'failed',
      errorMessage: '网络超时',
    });
    assert.equal(repo.getTimelinePostById(postId)?.errorMessage, '网络超时');
    assert.equal(repo.countPendingTimelinePosts(), 0);

    repo.updateTimelinePost(postId, {
      narrative: '清晨喝了一杯超香的拿铁',
      status: 'organized',
      errorMessage: null,
    });
    assert.equal(repo.getTimelinePostById(postId)?.errorMessage, null);

    repo.linkEntryToTimelinePost(postId, billId);
    let post = repo.getTimelinePostById(postId)!;
    assert.equal(post.links.length, 1);
    assert.equal(post.links[0].linkRole, 'referenced');
    assert.equal(post.links[0].keySummary, '¥35');
    assert.equal(post.links[0].entryTitle, '100% 现磨燕麦拿铁');

    // Editing the underlying entry immediately updates live entryTitle & keySummary in timeline post
    repo.updateEntry(billId, {
      title: '100% 冰博克拿铁',
      amount: 58,
      category: '餐饮美食',
      spent_at: '2026-11-28',
    });
    post = repo.getTimelinePostById(postId)!;
    assert.equal(post.links[0].entryTitle, '100% 冰博克拿铁');
    assert.equal(post.links[0].keySummary, '¥58');

    // Reverse lookup listTimelinePostsForEntry
    const postsForBill = repo.listTimelinePostsForEntry(billId);
    assert.equal(postsForBill.length, 1);
    assert.equal(postsForBill[0].id, postId);

    // Search with LIKE escaping matching linked entry text
    const pctHits = repo.listTimelinePosts({ searchQuery: '100% 冰博克' });
    assert.equal(pctHits.length, 1);
    assert.equal(pctHits[0].id, postId);

    // Filter by librarySlug & pagination
    const billPosts = repo.listTimelinePosts({ librarySlug: 'daily_bills' });
    assert.ok(billPosts.some((p) => p.id === postId));
    const page1 = repo.listTimelinePosts({ limit: 2, offset: 0 });
    const page2 = repo.listTimelinePosts({ limit: 2, offset: 2 });
    assert.equal(page1.length, 2);
    assert.ok(page2.length > 0);
    assert.notEqual(page1[0].id, page2[0].id);

    // Unlink
    repo.unlinkEntryFromTimelinePost(postId, billId);
    assert.equal(repo.getTimelinePostById(postId)?.links.length, 0);

    // Deleting post preserves image path in undone snapshot for GC safety
    repo.deleteTimelinePost(postId);
    assert.ok(
      repo.collectReferencedImagePaths().has('images/img_01TIMELINEPHOTO.jpg'),
      'Timeline image path inside undone delete snapshot must stay protected from orphan GC'
    );
  });
});

describe('5. Topic -> Timeline auto-sync & no-loop guarantee', () => {
  it('auto-creates topic_sync post linked as referenced when autoSyncTimeline=true, and respects skipTimelineSync & pref toggle', () => {
    const { repo } = createSeededRepo();
    const lizhi = repo.listHydratedEntries('books').find((b) => b.titleSummary === '长安的荔枝')!;
    const beforeCount = repo.listTimelinePosts().length;

    const rlogId = repo.createEntry('reading_logs', {
      book: [lizhi.id],
      read_date: '2026-11-28',
      duration_min: 40,
      end_page: 180,
      note: '驿站调度细节真绝',
    });

    const postsForLog = repo.listTimelinePostsForEntry(rlogId);
    assert.equal(postsForLog.length, 1);
    assert.equal(repo.listTimelinePosts().length, beforeCount + 1);
    const syncPost = postsForLog[0];
    assert.equal(syncPost.source, 'topic_sync');
    assert.equal(syncPost.status, 'organized');
    assert.equal(syncPost.occurredDate, '2026-11-28');
    assert.ok(syncPost.narrative.includes('阅读《长安的荔枝》40 分钟，读至第 180 页'));
    assert.equal(syncPost.links.length, 1);
    assert.equal(syncPost.links[0].entryId, rlogId);
    assert.equal(syncPost.links[0].linkRole, 'referenced');

    // Deleting topic_sync post even with deleteCreatedEntries=true must NEVER delete the entry
    repo.deleteTimelinePost(syncPost.id, { deleteCreatedEntries: true });
    assert.ok(
      repo.getHydratedEntryById(rlogId),
      'Topic entry linked as referenced must survive topic_sync post deletion'
    );

    // skipTimelineSync suppresses auto-sync
    const skippedId = repo.createEntry(
      'daily_bills',
      { title: '静默记账', amount: 18, category: '餐饮美食', spent_at: '2026-11-28' },
      { skipTimelineSync: true }
    );
    assert.equal(repo.listTimelinePostsForEntry(skippedId).length, 0);

    // autoSyncTimeline=false suppresses auto-sync
    repo.setLibraryPreferences('daily_bills', { autoSyncTimeline: false });
    const unsyncedId = repo.createEntry('daily_bills', {
      title: '关闭同步记账',
      amount: 22,
      category: '餐饮美食',
      spent_at: '2026-11-28',
    });
    assert.equal(repo.listTimelinePostsForEntry(unsyncedId).length, 0);
  });
});

describe('6. applyTimelineOrganization, replaceExistingCreated, atomicity & undo', () => {
  it('commits @prev:0 drafts without topic_sync duplicates, separates created vs referenced links, supports replaceExistingCreated & undo', () => {
    const { repo } = createSeededRepo();
    const existingAsset = repo.listHydratedEntries('my_assets')[0];
    const existingBook = repo.listHydratedEntries('books')[0];

    const postId = repo.createTimelinePost({
      rawInput: '新买了《太白金星有点烦》读了30分钟到45页，还给相机买了背带120元',
      occurredDate: '2026-11-28',
      status: 'pending',
    });
    const totalPostsBefore = repo.listTimelinePosts().length;

    const res1 = repo.applyTimelineOrganization(postId, {
      narrative: '开始读《太白金星有点烦》30 分钟至第 45 页，并给相机添置了背带（¥120）。',
      occurredDate: '2026-11-27',
      drafts: [
        {
          librarySlug: 'books',
          reason: '新建书籍',
          data: { book_title: '太白金星有点烦', author: '马伯庸', status: '在读', total_pages: 260 },
        },
        {
          librarySlug: 'reading_logs',
          reason: '关联刚创建的书籍',
          data: {
            book: ['@prev:0'],
            read_date: '2026-11-27',
            end_page: 45,
            duration_min: 30,
            note: '开篇很有意思',
          },
        },
        {
          librarySlug: 'daily_bills',
          reason: '关联已有装备',
          data: {
            title: '相机快拆背带',
            amount: 120,
            category: '数码配件',
            spent_at: '2026-11-27',
            related_asset: [existingAsset.id],
          },
        },
      ],
      referencedEntryIds: [existingBook.id],
      snapshotNote: 'AI 整理多专题日常',
    });

    assert.equal(res1.createdEntryIds.length, 3);
    assert.ok(res1.snapshotId);
    assert.equal(
      repo.listTimelinePosts().length,
      totalPostsBefore,
      'applyTimelineOrganization must NOT generate duplicate topic_sync posts'
    );

    const organized = repo.getTimelinePostById(postId)!;
    assert.equal(organized.status, 'organized');
    assert.equal(organized.occurredDate, '2026-11-27');
    assert.equal(organized.errorMessage, null);

    const roleByEntryId = new Map(organized.links.map((l) => [l.entryId, l.linkRole]));
    assert.equal(roleByEntryId.get(res1.createdEntryIds[0]), 'created', 'New book (@prev:0 target) must be created');
    assert.equal(roleByEntryId.get(res1.createdEntryIds[1]), 'created', 'New reading log must be created');
    assert.equal(roleByEntryId.get(res1.createdEntryIds[2]), 'created', 'New bill must be created');
    assert.equal(
      roleByEntryId.get(existingAsset.id),
      'referenced',
      'Existing relation target of created bill must be linked as referenced'
    );
    assert.equal(
      roleByEntryId.get(existingBook.id),
      'referenced',
      'Explicit referencedEntryIds must be linked as referenced'
    );

    // Failed re-organization with replaceExistingCreated must roll back atomically
    assert.throws(() =>
      repo.applyTimelineOrganization(postId, {
        narrative: '这次应该失败回滚',
        replaceExistingCreated: true,
        drafts: [
          {
            librarySlug: 'daily_bills',
            reason: '缺少必填金额',
            data: { title: '残缺账单', category: '餐饮美食', spent_at: '2026-11-27' },
          },
        ],
      })
    );
    assert.ok(repo.getHydratedEntryById(res1.createdEntryIds[0]), 'Rollback must preserve prior created book');
    assert.ok(repo.getHydratedEntryById(res1.createdEntryIds[2]), 'Rollback must preserve prior created bill');
    assert.equal(repo.getTimelinePostById(postId)?.narrative, organized.narrative);

    // Successful re-organization with replaceExistingCreated=true replaces ONLY created entries
    const res2 = repo.applyTimelineOrganization(postId, {
      narrative: '重新整理：记录一笔背带消费 ¥128。',
      replaceExistingCreated: true,
      drafts: [
        {
          librarySlug: 'daily_bills',
          reason: '修正后账单',
          data: {
            title: '相机真皮背带',
            amount: 128,
            category: '数码配件',
            spent_at: '2026-11-27',
            related_asset: [existingAsset.id],
          },
        },
      ],
      snapshotNote: '重新整理日常',
    });

    assert.equal(res2.createdEntryIds.length, 1);
    for (const oldCreatedId of res1.createdEntryIds) {
      assert.equal(repo.getHydratedEntryById(oldCreatedId), null, 'Prior created entries must be cleaned up');
    }
    assert.ok(repo.getHydratedEntryById(existingAsset.id), 'Referenced asset must NEVER be deleted');
    assert.ok(repo.getHydratedEntryById(existingBook.id), 'Referenced book must NEVER be deleted');

    // Undo res2 restores res1 created entries + relations + narrative
    const impact2 = repo.describeSnapshotUndoImpact(res2.snapshotId!);
    assert.equal(impact2.affectedEntriesCount, 1);
    repo.undoSnapshot(res2.snapshotId!);
    assert.equal(repo.getHydratedEntryById(res2.createdEntryIds[0]), null);
    for (const oldCreatedId of res1.createdEntryIds) {
      assert.ok(repo.getHydratedEntryById(oldCreatedId), 'Undo replaceExistingCreated must restore old created entries');
    }
    const restoredLog = repo.getHydratedEntryById(res1.createdEntryIds[1])!;
    assert.equal(
      restoredLog.entry.forwardLinks.book?.[0]?.id,
      res1.createdEntryIds[0],
      'Restored reading log relation to restored book must be intact'
    );
    assert.equal(repo.getTimelinePostById(postId)?.narrative, organized.narrative);

    // Undo res1 reverts post all the way back to pending with 0 links
    repo.undoSnapshot(res1.snapshotId!);
    const revertedPost = repo.getTimelinePostById(postId)!;
    assert.equal(revertedPost.status, 'pending');
    assert.equal(revertedPost.links.length, 0);
    for (const oldCreatedId of res1.createdEntryIds) {
      assert.equal(repo.getHydratedEntryById(oldCreatedId), null);
    }
    assert.ok(repo.getHydratedEntryById(existingAsset.id));
    assert.ok(repo.getHydratedEntryById(existingBook.id));
  });
});

describe('7. deleteTimelinePost protection & cross-layer undo snapshots', () => {
  it('deletes only created entries when deleteCreatedEntries=true, preserves referenced entries, and restores cleanly on undo', () => {
    const { repo } = createSeededRepo();
    const existingBook = repo.listHydratedEntries('books')[0];

    const postId = repo.createTimelinePost({
      rawInput: '新建书摘并引用书籍',
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    const { createdEntryIds } = repo.applyTimelineOrganization(postId, {
      narrative: '读完一节并写下笔记',
      drafts: [
        {
          librarySlug: 'reading_logs',
          reason: '新增阅读记录',
          data: {
            book: [existingBook.id],
            read_date: '2026-11-28',
            duration_min: 25,
            end_page: 160,
            note: '删动态测试书摘',
          },
        },
      ],
    });
    const createdLogId = createdEntryIds[0];

    // Case 1: deleteTimelinePost without deleteCreatedEntries keeps everything
    const snapKeep = repo.deleteTimelinePost(postId, { deleteCreatedEntries: false });
    assert.ok(snapKeep);
    assert.equal(repo.getTimelinePostById(postId), null);
    assert.ok(repo.getHydratedEntryById(createdLogId), 'Created entry must survive when deleteCreatedEntries=false');
    assert.ok(repo.getHydratedEntryById(existingBook.id));

    repo.undoSnapshot(snapKeep!);
    assert.equal(repo.getTimelinePostById(postId)?.links.length, 2);

    // Case 2: deleteTimelinePost with deleteCreatedEntries=true deletes ONLY created entry, NEVER referenced book
    const snapCascade = repo.deleteTimelinePost(postId, { deleteCreatedEntries: true });
    assert.ok(snapCascade);
    assert.equal(repo.getTimelinePostById(postId), null);
    assert.equal(repo.getHydratedEntryById(createdLogId), null, 'Created entry must be deleted');
    assert.ok(repo.getHydratedEntryById(existingBook.id), 'Referenced entry must NEVER be deleted');

    const delImpact = repo.describeSnapshotUndoImpact(snapCascade!);
    assert.equal(delImpact.affectedEntriesCount, 1);

    repo.undoSnapshot(snapCascade!);
    const restoredPost = repo.getTimelinePostById(postId)!;
    assert.ok(restoredPost);
    assert.equal(restoredPost.links.length, 2);
    const restoredLog = repo.getHydratedEntryById(createdLogId)!;
    assert.ok(restoredLog);
    assert.equal(restoredLog.entry.forwardLinks.book?.[0]?.id, existingBook.id);

    // Case 3: Deleting an entry directly and undoing restores its timeline link too
    const entryDelSnap = repo.deleteEntry(createdLogId)!;
    assert.equal(repo.getTimelinePostById(postId)?.links.length, 1);
    repo.undoSnapshot(entryDelSnap);
    assert.equal(repo.getTimelinePostById(postId)?.links.length, 2);

    // Case 4: Deleting an entire library and undoing restores timeline links to its entries too
    repo.deleteLibrary('reading_logs');
    assert.equal(repo.getTimelinePostById(postId)?.links.length, 1);
    const libDelSnap = repo
      .listSnapshots()
      .find((s) => !s.undone && s.actionSummary.includes('阅读记录'));
    assert.ok(libDelSnap);
    repo.undoSnapshot(libDelSnap.id);
    assert.equal(repo.getTimelinePostById(postId)?.links.length, 2);

    // Case 5: Deleting a post with deleteCreatedEntries=true when another post also links that entry, then undoing restores both posts' links
    const secondPostId = repo.createTimelinePost({
      rawInput: '另一条引用了同一书摘的动态',
      occurredDate: '2026-11-28',
    });
    repo.linkEntryToTimelinePost(secondPostId, createdLogId, 'referenced');
    assert.equal(repo.getTimelinePostById(secondPostId)?.links.length, 1);
    const delWithCrossLinkSnap = repo.deleteTimelinePost(postId, { deleteCreatedEntries: true })!;
    assert.equal(repo.getTimelinePostById(secondPostId)?.links.length, 0);
    repo.undoSnapshot(delWithCrossLinkSnap);
    assert.equal(repo.getTimelinePostById(postId)?.links.length, 2);
    assert.equal(repo.getTimelinePostById(secondPostId)?.links.length, 1);
  });
});

describe('8. Backup export/import round-trip (v2 and legacy v1 compatibility)', () => {
  it('round-trips v2 backups with timeline posts, links & library prefs, and imports legacy v1 backups cleanly', () => {
    const { repo } = createSeededRepo();
    repo.setLibraryPreferences('media_vault', { isEnabled: true, autoSyncTimeline: false });
    const customPostId = repo.createTimelinePost({
      rawInput: '备份测试原始文本',
      narrative: '备份测试正文',
      images: ['images/img_01BACKUPTEST.jpg'],
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    const v2Bundle = repo.exportBackupBundle();
    assert.equal(v2Bundle.version, 2);
    assert.ok(Array.isArray(v2Bundle.timelinePosts));
    assert.ok(Array.isArray(v2Bundle.timelineEntryLinks));
    assert.ok(v2Bundle.timelinePosts!.some((p) => p.id === customPostId));

    // Import v2 into fresh repository
    const freshCtx = createNodeSqliteDriver();
    const freshRepo = new OmniRepository(freshCtx.driver);
    freshRepo.importBackupBundle(v2Bundle);

    assert.equal(freshRepo.listTimelinePosts().length, repo.listTimelinePosts().length);
    const restoredCustom = freshRepo.getTimelinePostById(customPostId)!;
    assert.ok(restoredCustom);
    assert.equal(restoredCustom.status, 'pending');
    assert.deepEqual(restoredCustom.images, ['images/img_01BACKUPTEST.jpg']);
    assert.equal(freshRepo.getLibraryBySlug('media_vault')?.isEnabled, true);
    assert.equal(freshRepo.getLibraryBySlug('media_vault')?.autoSyncTimeline, false);
    assert.equal(freshRepo.getLibraryBySlug('med_cabinet')?.isEnabled, false);
    assert.ok(freshRepo.executeReadOnlyQuery('SELECT * FROM v_timeline').length > 0);

    // Construct legacy v1 backup (strip is_enabled, auto_sync_timeline, timelinePosts, timelineEntryLinks)
    const legacyV1Bundle: FullBackupBundle = {
      version: 1,
      exportedAt: v2Bundle.exportedAt,
      libraries: v2Bundle.libraries.map((lib) => {
        const clone = { ...lib };
        delete clone.is_enabled;
        delete clone.auto_sync_timeline;
        return clone;
      }),
      libraryViews: v2Bundle.libraryViews,
      libraryRelations: v2Bundle.libraryRelations,
      entries: v2Bundle.entries,
      relations: v2Bundle.relations,
      widgets: v2Bundle.widgets,
    };

    // Importing legacy v1 into a repo that currently has v2 timeline posts must wipe old timeline cleanly
    freshRepo.importBackupBundle(legacyV1Bundle);
    assert.equal(freshRepo.listTimelinePosts().length, 0);
    assert.equal(freshRepo.getLibraryBySlug('med_cabinet')?.isEnabled, true);
    assert.equal(freshRepo.getLibraryBySlug('media_vault')?.autoSyncTimeline, true);
    assert.equal(freshRepo.listLibraries().length, 8);
    assert.deepEqual(freshRepo.executeReadOnlyQuery('SELECT * FROM v_timeline'), []);

    // Legacy backup rows with explicit null values for is_enabled / auto_sync_timeline / show_on_home
    // must safely default (instead of Number(null) === 0 disabling the library)
    const nullColumnsV1Bundle: FullBackupBundle = {
      ...legacyV1Bundle,
      libraries: legacyV1Bundle.libraries.map((lib) => ({
        ...lib,
        is_enabled: null,
        auto_sync_timeline: null,
        show_on_home: null,
      })),
    };
    freshRepo.importBackupBundle(nullColumnsV1Bundle);
    const diaryAfterNull = freshRepo.getLibraryBySlug('diary')!;
    const rlogsAfterNull = freshRepo.getLibraryBySlug('reading_logs')!;
    assert.equal(diaryAfterNull.isEnabled, true);
    assert.equal(diaryAfterNull.autoSyncTimeline, true);
    assert.equal(diaryAfterNull.showOnHome, true);
    assert.equal(rlogsAfterNull.isEnabled, true);
    assert.equal(rlogsAfterNull.autoSyncTimeline, true);
    assert.equal(rlogsAfterNull.showOnHome, false, 'Child library with null show_on_home defaults to false');
  });
});

describe('9. Verifier-hardened edge cases: timeline_organized deferred relay & reserved timeline slug', () => {
  it('relays deferred restores in both directions across timeline_organized (replaceExistingCreated) and entry_deleted reverse-order undos', () => {
    const { repo } = createSeededRepo();
    const b1 = repo.listHydratedEntries('books')[0];

    // Repro 1: Org 1 creates L1 -> B1; deleteEntry(B1) detaches B1 from L1;
    // Org 2 with replaceExistingCreated deletes L1 into replacedEntries;
    // undo deleteEntry(B1) FIRST, then undo Org 2 => L1 must regain its link to B1!
    const post1 = repo.createTimelinePost({
      rawInput: '阅读记录测试 1',
      occurredDate: '2026-11-28',
      status: 'pending',
    });
    const org1 = repo.applyTimelineOrganization(post1, {
      narrative: '读了第一段',
      drafts: [
        {
          librarySlug: 'reading_logs',
          reason: '关联 B1',
          data: { book: [b1.id], read_date: '2026-11-28', end_page: 20, note: 'Repro 1 笔记' },
        },
      ],
    });
    const l1Id = org1.createdEntryIds[0];

    const snapDelB1 = repo.deleteEntry(b1.id)!;
    assert.deepEqual(repo.getHydratedEntryById(l1Id)?.entry.rawData.book, []);

    const org2 = repo.applyTimelineOrganization(post1, {
      narrative: '重新整理替换 L1',
      replaceExistingCreated: true,
      drafts: [
        {
          librarySlug: 'daily_bills',
          reason: '替换成账单',
          data: { title: '替换账单', amount: 10, category: '餐饮美食', spent_at: '2026-11-28' },
        },
      ],
    });
    assert.equal(repo.getHydratedEntryById(l1Id), null);

    // Reverse-order undo: restore B1 before restoring L1 via org2 undo
    repo.undoSnapshot(snapDelB1);
    assert.ok(repo.getHydratedEntryById(b1.id));
    repo.undoSnapshot(org2.snapshotId!);
    const restoredL1 = repo.getHydratedEntryById(l1Id)!;
    assert.ok(restoredL1);
    assert.deepEqual(restoredL1.entry.rawData.book, [b1.id]);
    assert.equal(restoredL1.entry.forwardLinks.book?.[0]?.id, b1.id);

    // Repro 2: Org A creates new book B_new; user creates L2 -> B_new; deleteEntry(L2);
    // Org B with replaceExistingCreated deletes B_new into replacedEntries;
    // undo deleteEntry(L2) FIRST, then undo Org B => L2 must regain its link to B_new!
    const post2 = repo.createTimelinePost({
      rawInput: '新书测试 2',
      occurredDate: '2026-11-28',
      status: 'pending',
    });
    const orgA = repo.applyTimelineOrganization(post2, {
      narrative: '新增书 B_new',
      drafts: [
        {
          librarySlug: 'books',
          reason: '新建书',
          data: { book_title: 'Repro 2 测试书', author: '作者', status: '在读', total_pages: 200 },
        },
      ],
    });
    const bNewId = orgA.createdEntryIds[0];
    const l2Id = repo.createEntry(
      'reading_logs',
      { book: [bNewId], read_date: '2026-11-28', end_page: 30, note: 'Repro 2 书摘' },
      { skipTimelineSync: true }
    );
    const snapDelL2 = repo.deleteEntry(l2Id)!;

    const orgB = repo.applyTimelineOrganization(post2, {
      narrative: '重新整理替换 B_new',
      replaceExistingCreated: true,
      drafts: [
        {
          librarySlug: 'daily_bills',
          reason: '替换成账单',
          data: { title: '替换账单 2', amount: 20, category: '餐饮美食', spent_at: '2026-11-28' },
        },
      ],
    });
    assert.equal(repo.getHydratedEntryById(bNewId), null);

    // Reverse-order undo: restore L2 while B_new is still deleted, then restore B_new via orgB undo
    repo.undoSnapshot(snapDelL2);
    assert.deepEqual(repo.getHydratedEntryById(l2Id)?.entry.rawData.book, []);
    repo.undoSnapshot(orgB.snapshotId!);
    assert.ok(repo.getHydratedEntryById(bNewId));
    const restoredL2 = repo.getHydratedEntryById(l2Id)!;
    assert.deepEqual(restoredL2.entry.rawData.book, [bNewId]);
    assert.equal(restoredL2.entry.forwardLinks.book?.[0]?.id, bNewId);
  });

  it('rejects reserved "timeline" slug and prevents clobbering or dropping v_timeline', () => {
    const { repo, driver } = createSeededRepo();
    const initialTimelineRows = repo.executeReadOnlyQuery('SELECT _id, occurred_date FROM v_timeline');
    assert.ok(initialTimelineRows.length >= 5);

    assert.throws(
      () =>
        repo.upsertLibrary({
          slug: 'timeline',
          name: '冲突测试库',
          description: '',
          icon: '⚠️',
          color: 'slate',
          fields: [{ key: 'title', label: '标题', type: 'text', required: true }],
          views: {
            card: {
              titleFieldKey: 'title',
              footerMetricKeys: [],
              sortDir: 'desc',
              highlightRules: [],
            },
          },
        }),
      /系统保留名称/
    );
    assert.equal(repo.getLibraryBySlug('timeline'), null);

    // Direct compiler/drop guards must also protect v_timeline
    assert.throws(
      () =>
        compileLibrarySqlView(driver, 'lib_fake', 'timeline', [
          { key: 'title', label: '标题', type: 'text', required: true },
        ]),
      /系统保留名称/
    );
    dropLibrarySqlView(driver, 'timeline');

    const afterGuardRows = repo.executeReadOnlyQuery('SELECT _id, occurred_date FROM v_timeline');
    assert.equal(afterGuardRows.length, initialTimelineRows.length);
  });
});
