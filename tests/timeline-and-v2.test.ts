import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { initCoreSchema, LATEST_SCHEMA_VERSION } from '../src/db/migrations';
import { OmniRepository, type FullBackupBundle } from '../src/db/repository';
import {
  extractRelativeImagePaths,
  sanitizeReadOnlySql,
  type SqlParam,
  type SyncSqlDriver,
} from '../src/db/types';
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

describe('1. Clean v2 schema, idempotency, cascades & v_timeline view', () => {
  it('initializes clean v2 schema without views_json, keeps empty DBs empty & exposes v_timeline', () => {
    const { driver } = createNodeSqliteDriver();
    const repo1 = new OmniRepository(driver);

    const ver = driver.getFirstSync<{ user_version: number }>('PRAGMA user_version');
    assert.equal(ver?.user_version, LATEST_SCHEMA_VERSION);
    assert.equal(LATEST_SCHEMA_VERSION, 4);

    const reminderCols = driver
      .getAllSync<{ name: string }>('PRAGMA table_info(reminder_rules)')
      .map((c) => c.name);
    assert.ok(reminderCols.includes('check_prompt'));
    assert.ok(reminderCols.includes('state_json'));

    const libCols = driver
      .getAllSync<{ name: string }>('PRAGMA table_info(libraries)')
      .map((c) => c.name);
    assert.equal(libCols.includes('views_json'), false, 'v2+ libraries table must not contain views_json');
    assert.ok(libCols.includes('is_enabled'));
    assert.ok(libCols.includes('auto_sync_timeline'));
    assert.ok(libCols.includes('ai_prompt'));
    assert.ok(libCols.includes('auto_organize'));

    assert.equal(repo1.listLibraries().length, 0);
    assert.equal(repo1.listTimelinePosts().length, 0);
    assert.deepEqual(repo1.getTimelineSummaryStats('2026-11-28'), {
      totalCount: 0,
      todayCount: 0,
      pendingCount: 0,
      failedCount: 0,
    });

    // Re-running initCoreSchema and constructing OmniRepository again must be fully idempotent
    initCoreSchema(driver);
    const repo2 = new OmniRepository(driver);
    assert.equal(repo2.listLibraries().length, 0);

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
    repo.applyTimelineOrganization(postId, {
      narrative: '级联测试动态',
      drafts: [],
      referencedEntryIds: [entryId],
    });

    const countLinks = () =>
      driver.getFirstSync<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM timeline_entry_links WHERE post_id = ? AND entry_id = ?',
        [postId, entryId]
      )?.cnt ?? 0;

    assert.equal(countLinks(), 1);
    driver.runSync('DELETE FROM entries WHERE id = ?', [entryId]);
    assert.equal(countLinks(), 0, 'Deleting entry must cascade-delete timeline_entry_links');

    const orgRes = repo.applyTimelineOrganization(postId, {
      narrative: '级联测试动态2',
      drafts: [
        {
          librarySlug: 'daily_bills',
          reason: '级联测试账单2',
          data: { title: '级联测试账单2', amount: 25, category: '餐饮美食', spent_at: '2026-11-28' },
        },
      ],
    });
    const entry2 = orgRes.createdEntryIds[0];
    driver.runSync('DELETE FROM timeline_posts WHERE id = ?', [postId]);
    const remainingForPost = driver.getFirstSync<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM timeline_entry_links WHERE post_id = ?',
      [postId]
    )?.cnt;
    assert.equal(remainingForPost, 0, 'Deleting timeline_post must cascade-delete timeline_entry_links');
    assert.ok(repo.getHydratedEntryById(entry2), 'Direct row delete of post does not cascade-delete entry');
  });
});

describe('2. Default daily templates, static on-demand extension catalog & library preferences', () => {
  it('seeds ONLY 5 enabled daily libraries with clean everyday wording and installs extension templates on demand', () => {
    const { repo } = createSeededRepo();
    const libs = repo.listLibraries();
    const bySlug = new Map(libs.map((l) => [l.slug, l]));

    assert.equal(libs.length, 5);
    for (const slug of ['diary', 'my_assets', 'daily_bills', 'books', 'reading_logs']) {
      const lib = bySlug.get(slug);
      assert.ok(lib, `${slug} must be seeded`);
      assert.equal(lib.isEnabled, true, `${slug} must be enabled by default`);
      assert.equal(lib.autoSyncTimeline, true, `${slug} must have autoSyncTimeline=true`);
    }
    for (const slug of ['media_vault', 'med_cabinet', 'health_logs']) {
      assert.equal(bySlug.has(slug), false, `${slug} must NOT be pre-seeded into DB`);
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

    // my_assets clean everyday wording (no geek/equipment jargon)
    const assets = bySlug.get('my_assets')!;
    assert.equal(assets.icon, '🛍️');
    assert.equal(assets.name, '物品与购物');
    assert.equal(assets.fields.find((f) => f.key === 'item_name')?.label, '物品名称');
    assert.equal(assets.fields.find((f) => f.key === 'status')?.label, '使用状态');
    const statusOpts = assets.fields.find((f) => f.key === 'status')?.options?.map((o) => o.value);
    assert.deepEqual(statusOpts, ['想买', '常用中', '偶尔使用', '闲置待出', '已出闲置']);
    const catOpts = assets.fields.find((f) => f.key === 'category')?.options?.map((o) => o.value);
    assert.deepEqual(catOpts, ['数码电子', '服饰鞋包', '居家生活', '运动户外', '其他好物']);
    assert.equal(assets.fields.find((f) => f.key === 'extra_spend')?.label, '后续配件/维护投入');
    assert.equal(assets.fields.find((f) => f.key === 'photo')?.type, 'image');

    // daily_bills clean description (no raw related_asset key) & relation label
    const bills = bySlug.get('daily_bills')!;
    assert.equal(bills.name, '消费记录');
    assert.equal(bills.description.includes('related_asset'), false);
    assert.equal(bills.fields.find((f) => f.key === 'related_asset')?.label, '关联物品（配件/维护）');

    // Default widgets use clean everyday titles
    const widgetTitles = repo.listAllDashboardWidgets().map((w) => w.title);
    assert.deepEqual(widgetTitles, ['消费累计支出', '物品净投入', '消费分类占比', '物品投入排行']);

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

    // Static extension catalog: listAvailableExtensionTemplates & installExtensionTemplate
    const availableBefore = repo.listAvailableExtensionTemplates();
    assert.deepEqual(
      availableBefore.map((t) => t.key),
      ['media_vault', 'health_bundle']
    );

    const mediaInstalled = repo.installExtensionTemplate('media_vault');
    assert.deepEqual(mediaInstalled, ['media_vault']);
    assert.equal(repo.getLibraryBySlug('media_vault')?.isEnabled, true);
    assert.equal(repo.getLibraryBySlug('media_vault')?.autoSyncTimeline, true);
    assert.equal(repo.listHydratedEntries('media_vault').length, 0, 'Installed extension template must have 0 fake sample entries');
    assert.deepEqual(
      repo.listAvailableExtensionTemplates().map((t) => t.key),
      ['health_bundle']
    );
    // Re-installing already installed template is a no-op
    assert.deepEqual(repo.installExtensionTemplate('media_vault'), []);

    const healthInstalled = repo.installExtensionTemplate('health_bundle');
    assert.deepEqual(healthInstalled, ['med_cabinet', 'health_logs']);
    assert.equal(repo.listHydratedEntries('med_cabinet').length, 0);
    assert.equal(repo.listHydratedEntries('health_logs').length, 0);
    assert.equal(repo.listAvailableExtensionTemplates().length, 0);
    assert.ok(
      repo
        .listLibraryRelations('med_cabinet')
        .some((r) => r.sourceLibrarySlug === 'health_logs' && r.fieldKey === 'medicines'),
      'Installing health_bundle must sync health_logs -> med_cabinet relation'
    );

    // Deleting one library in a multi-library bundle makes the bundle available again and re-install restores ONLY the missing library
    repo.deleteLibrary('health_logs');
    assert.deepEqual(
      repo.listAvailableExtensionTemplates().map((t) => t.key),
      ['health_bundle']
    );
    assert.deepEqual(repo.installExtensionTemplate('health_bundle'), ['health_logs']);

    assert.throws(() => repo.installExtensionTemplate('unknown_pack'), /未找到扩展分类模板/);

    // Preferences & enabledOnly catalog filtering
    assert.equal(repo.getLibraryCatalogItems(false).length, 8);
    assert.equal(repo.getLibraryCatalogItems(false, { enabledOnly: true }).length, 8);

    repo.setLibraryPreferences('media_vault', { isEnabled: false });
    assert.equal(repo.getLibraryBySlug('media_vault')?.isEnabled, false);
    assert.equal(repo.getLibraryCatalogItems(false, { enabledOnly: true }).length, 7);

    repo.setLibraryPreferences('daily_bills', { autoSyncTimeline: false });
    assert.equal(repo.getLibraryBySlug('daily_bills')?.autoSyncTimeline, false);
    assert.equal(repo.getLibraryBySlug('daily_bills')?.isEnabled, true);
  });
});

describe('3. Offline deterministic narrative generator & keySummary', () => {
  it('produces natural Chinese narratives for all built-in templates and custom libraries', () => {
    const { repo } = createSeededRepo();
    repo.installExtensionTemplate('health_bundle');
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
      status: '常用中',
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

    const statsBefore = repo.getTimelineSummaryStats('2026-11-28');
    const postId = repo.createTimelinePost({
      rawInput: '早上喝了咖啡',
      images: ['images/img_01TIMELINEPHOTO.jpg'],
      occurredDate: '2026-11-28',
      occurredAt: new Date(2026, 10, 28, 9, 0, 0).getTime(),
      status: 'pending',
    });
    assert.equal(repo.getTimelineSummaryStats().pendingCount, 1);
    assert.deepEqual(repo.getTimelineSummaryStats('2026-11-28'), {
      totalCount: statsBefore.totalCount + 1,
      todayCount: statsBefore.todayCount + 1,
      pendingCount: 1,
      failedCount: 0,
    });
    assert.ok(
      repo.collectReferencedImagePaths().has('images/img_01TIMELINEPHOTO.jpg'),
      'Timeline post images must be tracked by collectReferencedImagePaths'
    );

    repo.updateTimelinePost(postId, {
      status: 'failed',
      errorMessage: '网络超时',
    });
    assert.equal(repo.getTimelinePostById(postId)?.errorMessage, '网络超时');
    assert.equal(repo.getTimelineSummaryStats().pendingCount, 0);
    assert.equal(repo.getTimelineSummaryStats('2026-11-28').failedCount, 1);

    repo.applyTimelineOrganization(postId, {
      narrative: '清晨喝了一杯超香的拿铁',
      drafts: [],
      referencedEntryIds: [billId],
    });
    assert.equal(repo.getTimelinePostById(postId)?.errorMessage, null);
    assert.equal(repo.getTimelineSummaryStats('2026-11-28').failedCount, 0);

    let post = repo.getTimelinePostById(postId)!;
    assert.equal(post.links.length, 1);
    assert.equal(post.links[0].linkRole, 'referenced');
    assert.equal(post.links[0].keySummary, '¥35');
    assert.equal(post.links[0].entryTitle, '100% 现磨燕麦拿铁');

    // Editing the underlying entry immediately updates live entryTitle & keySummary without overwriting source='timeline' narrative
    repo.updateEntry(billId, {
      title: '100% 冰博克拿铁',
      amount: 58,
      category: '餐饮美食',
      spent_at: '2026-11-28',
    });
    post = repo.getTimelinePostById(postId)!;
    assert.equal(post.narrative, '清晨喝了一杯超香的拿铁');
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

    // Filter by occurredDate & date counts summary
    const datedPostId = repo.createTimelinePost({
      rawInput: '补记一条 10 月的日常',
      occurredDate: '2026-10-15',
      status: 'organized',
    });
    const oct15Posts = repo.listTimelinePosts({ occurredDate: '2026-10-15' });
    assert.equal(oct15Posts.length, 1);
    assert.equal(oct15Posts[0].id, datedPostId);
    const octCounts = repo.listTimelineDateCounts('2026-10');
    assert.equal(octCounts.get('2026-10-15'), 1);
    const allCounts = repo.listTimelineDateCounts();
    assert.equal(allCounts.get('2026-10-15'), 1);
    assert.ok((allCounts.get(post.occurredDate) ?? 0) >= 1);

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
    repo.applyTimelineOrganization(secondPostId, {
      narrative: '另一条引用了同一书摘的动态',
      drafts: [],
      referencedEntryIds: [createdLogId],
    });
    assert.equal(repo.getTimelinePostById(secondPostId)?.links.length, 1);
    const delWithCrossLinkSnap = repo.deleteTimelinePost(postId, { deleteCreatedEntries: true })!;
    assert.equal(repo.getTimelinePostById(secondPostId)?.links.length, 0);
    repo.undoSnapshot(delWithCrossLinkSnap);
    assert.equal(repo.getTimelinePostById(postId)?.links.length, 2);
    assert.equal(repo.getTimelinePostById(secondPostId)?.links.length, 1);
  });
});

describe('8. Clean v2 backup export/import round-trip', () => {
  it('round-trips clean v2 backups without write-only relation arrays and rejects legacy v1 backups', () => {
    const { repo } = createSeededRepo();
    repo.installExtensionTemplate('media_vault');
    repo.setLibraryPreferences('media_vault', { isEnabled: false, autoSyncTimeline: false });
    const customPostId = repo.createTimelinePost({
      rawInput: '备份测试原始文本',
      narrative: '备份测试正文',
      images: ['images/img_01BACKUPTEST.jpg'],
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    const v2Bundle = repo.exportBackupBundle();
    assert.equal(v2Bundle.version, 2);
    assert.equal('libraryRelations' in v2Bundle, false, 'Write-only libraryRelations must not be exported');
    assert.equal('relations' in v2Bundle, false, 'Write-only relations must not be exported');
    assert.ok(Array.isArray(v2Bundle.timelinePosts));
    assert.ok(Array.isArray(v2Bundle.timelineEntryLinks));
    assert.ok(v2Bundle.timelinePosts.some((p) => p.id === customPostId));
    assert.equal(
      v2Bundle.libraries.some((l) => 'views_json' in l),
      false,
      'Exported libraries must not include views_json'
    );

    // Import v2 into fresh repository
    const freshCtx = createNodeSqliteDriver();
    const freshRepo = new OmniRepository(freshCtx.driver);
    freshRepo.importBackupBundle(v2Bundle);

    assert.equal(freshRepo.listTimelinePosts().length, repo.listTimelinePosts().length);
    const restoredCustom = freshRepo.getTimelinePostById(customPostId)!;
    assert.ok(restoredCustom);
    assert.equal(restoredCustom.status, 'pending');
    assert.deepEqual(restoredCustom.images, ['images/img_01BACKUPTEST.jpg']);
    assert.equal(freshRepo.getLibraryBySlug('media_vault')?.isEnabled, false);
    assert.equal(freshRepo.getLibraryBySlug('media_vault')?.autoSyncTimeline, false);
    assert.equal(freshRepo.listLibraryRelations().length, repo.listLibraryRelations().length);
    assert.ok(freshRepo.executeReadOnlyQuery('SELECT * FROM v_timeline').length > 0);

    // Rejects legacy v1 backup payload cleanly
    const legacyPayload = {
      ...v2Bundle,
      version: 1,
    } as unknown as FullBackupBundle;
    assert.throws(() => freshRepo.importBackupBundle(legacyPayload), /仅支持 v2/);
  });
});

describe('10. isEnabled leak closures & all 4 topic_sync edge fixes', () => {
  it('filters disabled libraries by default across search, recent, child sections, backlinks & dashboard widgets', () => {
    const { repo } = createSeededRepo();
    repo.installExtensionTemplate('health_bundle');

    const medId = repo.createEntry(
      'med_cabinet',
      { med_name: '布洛芬缓释胶囊', purpose: '退烧止痛', stock_count: 12, expiry_date: '2027-06-01' },
      { skipTimelineSync: true }
    );
    const healthLogId = repo.createEntry(
      'health_logs',
      { log_title: '发烧吃布洛芬打卡', log_date: '2026-11-28', medicines: [medId], dose_units: 1 },
      { skipTimelineSync: true }
    );
    assert.ok(healthLogId);

    // Disable med_cabinet & reading_logs & my_assets
    repo.setLibraryPreferences('med_cabinet', { isEnabled: false });
    repo.setLibraryPreferences('reading_logs', { isEnabled: false });
    repo.setLibraryPreferences('my_assets', { isEnabled: false });

    // 1. searchEntrySummaries defaults to enabledOnly=true
    assert.equal(repo.searchEntrySummaries('布洛芬缓释胶囊').length, 0);
    assert.equal(repo.searchEntrySummaries('布洛芬缓释胶囊', 30, { enabledOnly: false }).length, 1);

    // 2. listRecentEntrySummaries defaults to enabledOnly=true
    const recentEnabled = repo.listRecentEntrySummaries(20);
    assert.equal(
      recentEnabled.some((h) => h.librarySlug === 'med_cabinet' || h.librarySlug === 'reading_logs' || h.librarySlug === 'my_assets'),
      false
    );
    const recentAll = repo.listRecentEntrySummaries(20, { enabledOnly: false });
    assert.ok(recentAll.some((h) => h.id === medId));

    // 3. listChildLibraries(enabledOnly) & listChildSectionsForEntry
    assert.equal(repo.listChildLibraries('books').length, 1);
    assert.equal(repo.listChildLibraries('books', { enabledOnly: true }).length, 0);
    const lizhi = repo.listHydratedEntries('books')[0];
    assert.equal(repo.listChildSectionsForEntry(lizhi.id, 'books').length, 0);
    assert.equal(repo.listChildSectionsForEntry(lizhi.id, 'books', { enabledOnly: false }).length, 1);

    // 4. listBacklinkGroupsForEntry filters disabled source libraries by default
    repo.setLibraryPreferences('daily_bills', { isEnabled: false });
    const sony = repo.listHydratedEntries('my_assets').find((a) => a.titleSummary.includes('Sony'))!;
    assert.equal(repo.listBacklinkGroupsForEntry(sony.id).length, 0);
    assert.equal(repo.listBacklinkGroupsForEntry(sony.id, undefined, { enabledOnly: false }).length, 1);

    // 5. listAllDashboardWidgets filters disabled libraries & saveDashboardWidget does NOT auto-add stats view to disabled library
    assert.equal(repo.listAllDashboardWidgets().length, 0, 'All 4 default widgets reference disabled my_assets or daily_bills');
    assert.equal(repo.listAllDashboardWidgets({ enabledOnly: false }).length, 4);

    assert.equal(
      repo.getLibraryBySlug('med_cabinet')!.viewList.some((v) => v.viewType === 'stats'),
      false
    );
    repo.saveDashboardWidget(
      {
        id: 'wdg_disabled_med',
        title: '药箱计数',
        chartType: 'kpi_number',
        readonlySql: 'SELECT COUNT(*) AS cnt FROM v_med_cabinet',
        yKey: 'cnt',
        accentTone: 'rose',
      },
      'med_cabinet'
    );
    assert.equal(
      repo.getLibraryBySlug('med_cabinet')!.viewList.some((v) => v.viewType === 'stats'),
      false,
      'saveDashboardWidget must NOT auto-add stats view to a disabled library'
    );
    assert.equal(
      repo.listAllDashboardWidgets().some((w) => w.id === 'wdg_disabled_med'),
      false,
      'Widget for disabled library must be hidden when enabledOnly=true'
    );
  });

  it('fixes all 4 topic_sync edge bugs: disabled guard, image carry-over, parent+child filter, live update & orphan cleanup/undo', () => {
    const { repo } = createSeededRepo();
    repo.installExtensionTemplate('media_vault');
    repo.setLibraryPreferences('media_vault', { isEnabled: false, autoSyncTimeline: true });

    // Bug 1: Disabled library must NOT emit topic_sync timeline post even when autoSyncTimeline=true
    const disabledMediaId = repo.createEntry('media_vault', {
      work_title: '停用库电影',
      media_type: '电影',
      finished_date: '2026-11-28',
    });
    assert.equal(repo.listTimelinePostsForEntry(disabledMediaId).length, 0);

    // Bug 2: createEntry extracts image fields into timeline_posts.images_json
    const lizhi = repo.listHydratedEntries('books').find((b) => b.titleSummary === '长安的荔枝')!;
    const rlogId = repo.createEntry('reading_logs', {
      book: [lizhi.id],
      read_date: '2026-11-28',
      duration_min: 45,
      end_page: 190,
      note: '实拍书页金句',
      page_photo: 'images/img_01BOOKPAGE.jpg',
    });
    const syncedPosts = repo.listTimelinePostsForEntry(rlogId);
    assert.equal(syncedPosts.length, 1);
    const syncPostId = syncedPosts[0].id;
    assert.deepEqual(syncedPosts[0].images, ['images/img_01BOOKPAGE.jpg']);
    assert.ok(syncedPosts[0].narrative.includes('45 分钟'));
    assert.ok(syncedPosts[0].narrative.includes('第 190 页'));

    // Bug 3: listTimelinePosts({ librarySlug: 'books' }) includes enabled child reading_logs topic_sync posts
    const booksPosts = repo.listTimelinePosts({ librarySlug: 'books' });
    assert.ok(
      booksPosts.some((p) => p.id === syncPostId),
      'Filtering Daily Timeline by parent library (books) must include synced child reading_logs posts'
    );
    // Disabling reading_logs excludes it from parent filter
    repo.setLibraryPreferences('reading_logs', { isEnabled: false });
    assert.equal(
      repo.listTimelinePosts({ librarySlug: 'books' }).some((p) => p.id === syncPostId),
      false
    );
    repo.setLibraryPreferences('reading_logs', { isEnabled: true });

    // Bug 4a: updateEntry refreshes narrative, occurredDate & images on exclusive topic_sync post
    repo.updateEntry(rlogId, {
      book: [lizhi.id],
      read_date: '2026-11-29',
      duration_min: 60,
      end_page: 210,
      note: '读到高潮部分了',
      page_photo: 'images/img_02UPDATEDPAGE.jpg',
    });
    const refreshedSync = repo.getTimelinePostById(syncPostId)!;
    assert.equal(refreshedSync.occurredDate, '2026-11-29');
    assert.ok(refreshedSync.narrative.includes('60 分钟'));
    assert.ok(refreshedSync.narrative.includes('第 210 页'));
    assert.ok(refreshedSync.narrative.includes('读到高潮部分了'));
    assert.deepEqual(refreshedSync.images, ['images/img_02UPDATEDPAGE.jpg']);

    // Bug 4b: deleteEntry deletes orphaned topic_sync post, protects image in snapshot, and undo restores post + link cleanly
    const delSnapId = repo.deleteEntry(rlogId)!;
    assert.ok(delSnapId);
    assert.equal(repo.getHydratedEntryById(rlogId), null);
    assert.equal(
      repo.getTimelinePostById(syncPostId),
      null,
      'Deleting entry must clean up orphaned topic_sync post with 0 remaining links'
    );
    assert.ok(
      repo.collectReferencedImagePaths().has('images/img_02UPDATEDPAGE.jpg'),
      'Image in undoable entry_deleted snapshot must stay protected from GC'
    );

    repo.undoSnapshot(delSnapId);
    assert.ok(repo.getHydratedEntryById(rlogId), 'Undoing deleteEntry must restore the entry');
    const restoredSync = repo.getTimelinePostById(syncPostId);
    assert.ok(restoredSync, 'Undoing deleteEntry must restore the deleted topic_sync post');
    assert.equal(restoredSync.source, 'topic_sync');
    assert.equal(restoredSync.occurredDate, '2026-11-29');
    assert.deepEqual(restoredSync.images, ['images/img_02UPDATEDPAGE.jpg']);
    assert.equal(restoredSync.links.length, 1);
    assert.equal(restoredSync.links[0].entryId, rlogId);
    assert.equal(restoredSync.links[0].linkRole, 'referenced');

    // deleteLibrary also cleans orphaned topic_sync posts and restores them on undo
    repo.deleteLibrary('reading_logs');
    assert.equal(repo.getTimelinePostById(syncPostId), null);
    const delLibSnap = repo.listSnapshots().find((s) => !s.undone && s.actionSummary.includes('阅读记录'))!;
    assert.ok(delLibSnap);
    repo.undoSnapshot(delLibSnap.id);
    const restoredAfterLibUndo = repo.getTimelinePostById(syncPostId);
    assert.ok(restoredAfterLibUndo);
    assert.equal(restoredAfterLibUndo.links.length, 1);
    assert.equal(restoredAfterLibUndo.links[0].entryId, rlogId);

    // Extra edge checks:
    // 1. Editing an entry without a date field preserves its original topic_sync occurredDate
    const bookId = repo.createEntry('books', {
      book_title: '置身事内',
      author: '兰小欢',
      status: '在读',
    });
    const bookSyncPost = repo.listTimelinePostsForEntry(bookId)[0];
    assert.ok(bookSyncPost);
    const origOccurredDate = bookSyncPost.occurredDate;
    repo.updateEntry(bookId, {
      book_title: '置身事内',
      author: '兰小欢',
      status: '已读完',
    });
    const updatedBookSync = repo.getTimelinePostById(bookSyncPost.id)!;
    assert.equal(updatedBookSync.occurredDate, origOccurredDate);
    assert.ok(updatedBookSync.narrative.includes('读完了《置身事内》'));

    // 2. Deleting an entry linked to BOTH a topic_sync post and a user timeline post deletes ONLY the topic_sync post
    const userTimelinePostId = repo.createTimelinePost({
      rawInput: '顺手提到置身事内',
      occurredDate: '2026-11-28',
    });
    repo.applyTimelineOrganization(userTimelinePostId, {
      narrative: '今天复盘了《置身事内》的观点。',
      drafts: [],
      referencedEntryIds: [bookId],
    });
    const delBookSnap = repo.deleteEntry(bookId)!;
    assert.equal(repo.getTimelinePostById(bookSyncPost.id), null, 'Orphaned topic_sync post must be deleted');
    assert.ok(repo.getTimelinePostById(userTimelinePostId), 'User-authored timeline post must survive');
    assert.equal(repo.getTimelinePostById(userTimelinePostId)?.links.length, 0);

    repo.undoSnapshot(delBookSnap);
    assert.ok(repo.getTimelinePostById(bookSyncPost.id));
    assert.equal(repo.getTimelinePostById(bookSyncPost.id)?.links.length, 1);
    assert.equal(repo.getTimelinePostById(userTimelinePostId)?.links.length, 1);

    // 3. Shared extractRelativeImagePaths helper matches deduplicated image paths cleanly
    assert.deepEqual(
      extractRelativeImagePaths('{"a":"images/img_01ABC.jpg","b":"images/img_02DEF.png","c":"https://x.com/1.jpg"}'),
      ['images/img_01ABC.jpg', 'images/img_02DEF.png']
    );
    assert.deepEqual(extractRelativeImagePaths(''), []);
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
