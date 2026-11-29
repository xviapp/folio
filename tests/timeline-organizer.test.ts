import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { runAnalystAgent, runArchitectAgent } from '../src/ai/agents';
import {
  buildAnalystSystemPrompt,
  buildArchitectSystemPrompt,
  buildDatabaseCatalogPrompt,
  buildTimelineOrganizeSystemPrompt,
} from '../src/ai/prompts';
import {
  getTimelineOrganizeJsonSchema,
  parseAndValidateAiJson,
  TimelineOrganizeResultSchema,
  type TimelineOrganizeResult,
} from '../src/ai/schemas';
import {
  buildContextualExamples,
  getPrimarySendLabel,
  getRoleSafetyHint,
  getSceneHeaderConfig,
  getSceneInputPlaceholder,
  resolveRoleForScene,
} from '../src/components/ai/omni-capture/scene-config';
import { OmniRepository } from '../src/db/repository';
import { sanitizeReadOnlySql, type SqlParam, type SyncSqlDriver } from '../src/db/types';
import {
  collectReferencedExistingEntryIds,
  extractRelationTokens,
  isBatchRefToken,
  makeDraftRefToken,
  normalizeCaptureDrafts,
  parseBatchRefToken,
  resolveDraftDataForCommit,
  resolveRelationToken,
} from '../src/engine/capture-drafts';
import {
  isTimelinePostOrganizing,
  organizePendingTimelinePosts,
  organizeTimelinePost,
} from '../src/engine/timeline-organizer';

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

describe('1. TimelineOrganizeResultSchema & prompt catalog', () => {
  it('validates TimelineOrganizeResultSchema with defaults and rejects invalid occurredDate', () => {
    const fencedJson = `\`\`\`json
{
  "narrative": "今晚读《三体》40 分钟到第 120 页，顺便买了杯拿铁 28 元。",
  "occurredDate": "2026-11-27",
  "drafts": [
    {
      "librarySlug": "books",
      "reason": "新建书籍",
      "data": { "book_title": "三体", "status": "在读" }
    },
    {
      "librarySlug": "reading_logs",
      "reason": "记录阅读进度",
      "data": { "book": ["@prev:0"], "end_page": 120, "duration_min": 40, "read_date": "2026-11-27" }
    }
  ],
  "referencedEntryIds": ["ent_existing_1"],
  "assistantNote": "已归类到 📚 阅读书架 · 📝 阅读记录"
}
\`\`\``;

    const parsed = parseAndValidateAiJson(fencedJson, TimelineOrganizeResultSchema);
    assert.equal(parsed.occurredDate, '2026-11-27');
    assert.equal(parsed.drafts.length, 2);
    assert.deepEqual(parsed.referencedEntryIds, ['ent_existing_1']);
    assert.equal(parsed.assistantNote, '已归类到 📚 阅读书架 · 📝 阅读记录');

    // Omitted optional fields use defaults cleanly
    const minimal = parseAndValidateAiJson(
      JSON.stringify({
        narrative: '今天散步吹吹风，心情轻松很多。',
        assistantNote: '已整理为日常记录',
      }),
      TimelineOrganizeResultSchema
    );
    assert.equal(minimal.occurredDate, undefined);
    assert.deepEqual(minimal.drafts, []);
    assert.deepEqual(minimal.referencedEntryIds, []);

    // Malformed occurredDate fails validation
    assert.throws(
      () =>
        parseAndValidateAiJson(
          JSON.stringify({
            narrative: '昨天买了咖啡',
            occurredDate: '2026/11/27',
            assistantNote: '已归类',
          }),
          TimelineOrganizeResultSchema
        ),
      /Zod 校验/
    );

    const jsonSchema = getTimelineOrganizeJsonSchema() as {
      properties?: Record<string, unknown>;
    };
    assert.ok(jsonSchema.properties?.narrative);
    assert.ok(jsonSchema.properties?.occurredDate);
    assert.ok(jsonSchema.properties?.drafts);
    assert.ok(jsonSchema.properties?.referencedEntryIds);
    assert.ok(jsonSchema.properties?.assistantNote);
  });

  it('documents v_timeline & timeline_entry_links in database catalog and analyst prompt', () => {
    const { repo } = createSeededRepo();
    const enabledItems = repo.getLibraryCatalogItems(true, { enabledOnly: true });
    const enabledSlugs = enabledItems.map((i) => i.slug);

    assert.ok(enabledSlugs.includes('diary'));
    assert.ok(enabledSlugs.includes('daily_bills'));
    assert.ok(enabledSlugs.includes('my_assets'));
    assert.ok(enabledSlugs.includes('books'));
    assert.ok(enabledSlugs.includes('reading_logs'));
    assert.ok(!enabledSlugs.includes('media_vault'));
    assert.ok(!enabledSlugs.includes('med_cabinet'));
    assert.ok(!enabledSlugs.includes('health_logs'));

    const catalogPrompt = buildDatabaseCatalogPrompt(enabledItems);
    assert.match(catalogPrompt, /v_timeline\(_id, occurred_date, occurred_at, narrative, raw_input, status, source, created_at, updated_at\)/);
    assert.match(catalogPrompt, /timeline_entry_links\(post_id, entry_id, link_role, sort_order\)/);
    assert.ok(!catalogPrompt.includes('v_media_vault'));
    assert.match(catalogPrompt, /AI 规则: .*个人情绪抒发/);
    assert.match(catalogPrompt, /\[AI提示:首次购买新物品主体时必须留空/);

    // Even when libraries array is empty, v_timeline & timeline_entry_links remain documented
    const emptyCatalogPrompt = buildDatabaseCatalogPrompt([]);
    assert.match(emptyCatalogPrompt, /v_timeline/);
    assert.match(emptyCatalogPrompt, /timeline_entry_links/);

    // Global organizer system prompt is 100% data-driven with zero hardcoded library slugs
    const organizerSystem = buildTimelineOrganizeSystemPrompt('{"type":"object"}');
    assert.match(organizerSystem, /Rule 1\.B/);
    assert.match(organizerSystem, /AI 规则/);
    assert.match(organizerSystem, /\[AI提示/);
    assert.match(organizerSystem, /@prev:0/);
    assert.doesNotMatch(organizerSystem, /daily_bills|my_assets|related_asset|diary/);

    const analystSystem = buildAnalystSystemPrompt('{"type":"object"}');
    assert.match(analystSystem, /v_timeline/);
    assert.match(analystSystem, /timeline_entry_links/);
  });
});

describe('2. organizeTimelinePost happy path, @prev:0 atomic linking & undo', () => {
  it('commits multi-draft @prev:0 parent-child drafts + referenced existing entry cleanly', async () => {
    const { repo } = createSeededRepo();
    const existingAssets = repo.listHydratedEntries('my_assets');
    assert.ok(existingAssets.length > 0);
    const referencedAssetId = existingAssets[0].id;

    const initialPostCount = repo.listTimelinePosts().length;
    const postId = repo.createTimelinePost({
      rawInput: '昨天 58 买了《三体》，顺便晚上读了 35 分钟到第 80 页',
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    const outcome = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      aiRunner: async (_repo, params): Promise<TimelineOrganizeResult> => {
        assert.equal(params.occurredDateHint, '2026-11-28');
        return {
          narrative: '昨天花 58 元买了《三体》，晚上读了 35 分钟到第 80 页。',
          occurredDate: '2026-11-27',
          drafts: [
            {
              librarySlug: 'books',
              reason: '书架新增《三体》',
              data: {
                book_title: '三体',
                author: '刘慈欣',
                status: '在读',
                total_pages: 302,
              },
            },
            {
              librarySlug: 'reading_logs',
              reason: '记录本次阅读进度并关联新书',
              data: {
                book: ['@prev:0'],
                end_page: 80,
                duration_min: 35,
                read_date: '2026-11-27',
                note: '开篇悬念很强',
              },
            },
            {
              librarySlug: 'daily_bills',
              reason: '记录购书支出（初始购买不填 related_asset 防重复计费）',
              data: {
                title: '购买《三体》',
                amount: 58,
                category: '文化订阅',
                spent_at: '2026-11-27',
                related_asset: [],
              },
            },
          ],
          referencedEntryIds: [referencedAssetId],
          assistantNote: '已归类到 📚 阅读书架 · 📝 阅读记录 · 🧾 消费记录',
        };
      },
    });

    assert.equal(outcome.ok, true);
    if (!outcome.ok) return;

    assert.equal(outcome.createdEntryIds.length, 3);
    assert.ok(outcome.snapshotId);
    assert.equal(outcome.assistantNote, '已归类到 📚 阅读书架 · 📝 阅读记录 · 🧾 消费记录');
    assert.deepEqual(outcome.summaryLabels, ['📚 阅读书架', '📝 阅读记录', '🧾 消费记录']);

    // No duplicate topic_sync timeline posts created during applyTimelineOrganization
    assert.equal(repo.listTimelinePosts().length, initialPostCount + 1);

    const updatedPost = repo.getTimelinePostById(postId);
    assert.ok(updatedPost);
    assert.equal(updatedPost.status, 'organized');
    assert.equal(updatedPost.errorMessage, null);
    assert.equal(updatedPost.occurredDate, '2026-11-27');
    assert.equal(updatedPost.narrative, '昨天花 58 元买了《三体》，晚上读了 35 分钟到第 80 页。');

    const createdLinks = updatedPost.links.filter((l) => l.linkRole === 'created');
    const refLinks = updatedPost.links.filter((l) => l.linkRole === 'referenced');
    assert.equal(createdLinks.length, 3);
    assert.equal(refLinks.length, 1);
    assert.equal(refLinks[0].entryId, referencedAssetId);

    // Verify @prev:0 resolved to actual created book ID and rolled up onto the book
    const [createdBookId, createdLogId] = outcome.createdEntryIds;
    const hydratedLog = repo.getHydratedEntryById(createdLogId);
    assert.ok(hydratedLog);
    assert.equal(hydratedLog.entry.forwardLinks.book?.[0]?.id, createdBookId);

    const hydratedBook = repo.getHydratedEntryById(createdBookId);
    assert.ok(hydratedBook);
    assert.equal(hydratedBook.entry.computedData.current_page, 80);
    assert.equal(hydratedBook.entry.computedData.total_minutes, 35);

    // Undo snapshot reverts organization cleanly while keeping referenced existing entry
    repo.undoSnapshot(outcome.snapshotId!);
    const revertedPost = repo.getTimelinePostById(postId);
    assert.equal(revertedPost?.status, 'pending');
    assert.equal(revertedPost?.links.length, 0);
    assert.equal(repo.getHydratedEntryById(createdBookId), null);
    assert.ok(repo.getHydratedEntryById(referencedAssetId));
  });
});

describe('3. Sanitization resilience against AI hallucinations & disabled libraries', () => {
  it('filters unknown/disabled slugs without breaking subsequent @prev references and strips invalid relation tokens', async () => {
    const { repo } = createSeededRepo();
    const existingAssets = repo.listHydratedEntries('my_assets');
    const existingDiaries = repo.listHydratedEntries('diary');
    assert.ok(existingAssets.length >= 2);
    assert.ok(existingDiaries.length >= 1);

    const asset1 = existingAssets[0].id;
    const asset2 = existingAssets[1].id;
    const wrongLibDiaryId = existingDiaries[0].id;

    const postId = repo.createTimelinePost({
      rawInput: '看了部电影，读了《基地》到 45 页，还买了相机配件 99 元',
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    const outcome = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      aiRunner: async (): Promise<TimelineOrganizeResult> => ({
        narrative: '看了电影并读了《基地》到第 45 页，还买了 99 元配件。',
        drafts: [
          // Index 0: disabled library (should be dropped cleanly)
          {
            librarySlug: 'media_vault',
            reason: '停用专题不应写入',
            data: { title: '星际穿越', media_type: '电影', status: '已看' },
          },
          // Index 1: unknown library slug (should be dropped cleanly)
          {
            librarySlug: 'nonexistent_topic',
            reason: '虚构专题不应写入',
            data: { title: '幻觉条目' },
          },
          // Index 2: valid book
          {
            librarySlug: 'books',
            reason: '新建书籍',
            data: { book_title: '基地', status: '在读' },
          },
          // Index 3: reading log referencing @prev:2 (still valid!) plus hallucinated/dropped tokens
          {
            librarySlug: 'reading_logs',
            reason: '阅读进度',
            data: {
              book: ['@prev:2', 'ent_hallucinated_404', '@prev:0', '@prev:bad'],
              end_page: 45,
              // omit required read_date to test default fallback to post.occurredDate
            },
          },
          // Index 4: daily_bills with wrong-library token + 2 valid assets on single-select relation
          {
            librarySlug: 'daily_bills',
            reason: '配件消费',
            data: {
              title: '相机滤镜',
              amount: 99,
              category: '数码配件',
              related_asset: [wrongLibDiaryId, asset1, asset2],
            },
          },
          // Index 5: malformed draft missing required amount (should be skipped without aborting batch)
          {
            librarySlug: 'daily_bills',
            reason: '残缺草稿',
            data: {
              title: '缺金额的账单',
              category: '餐饮美食',
            },
          },
        ],
        referencedEntryIds: ['ent_does_not_exist', '@prev:2', asset1],
        assistantNote: '已归类到 🎬 影视游 · 📚 阅读书架',
      }),
    });

    assert.equal(outcome.ok, true);
    if (!outcome.ok) return;

    // Only books (idx 2), reading_logs (idx 3), and valid daily_bills (idx 4) should commit
    assert.equal(outcome.createdEntryIds.length, 3);
    assert.deepEqual(outcome.summaryLabels, ['📚 阅读书架', '📝 阅读记录', '🧾 消费记录']);
    // Honest fallback note when some drafts were dropped
    assert.equal(outcome.assistantNote, '已归类到 📚 阅读书架 · 📝 阅读记录 · 🧾 消费记录');

    const [bookId, logId, billId] = outcome.createdEntryIds;
    const hydratedLog = repo.getHydratedEntryById(logId);
    assert.ok(hydratedLog);
    assert.equal(hydratedLog.entry.forwardLinks.book?.length, 1);
    assert.equal(hydratedLog.entry.forwardLinks.book?.[0]?.id, bookId);
    assert.equal(hydratedLog.entry.rawData.read_date, '2026-11-28');

    const hydratedBill = repo.getHydratedEntryById(billId);
    assert.ok(hydratedBill);
    assert.equal(hydratedBill.entry.forwardLinks.related_asset?.length, 1);
    assert.equal(hydratedBill.entry.forwardLinks.related_asset?.[0]?.id, asset1);
    assert.equal(hydratedBill.entry.rawData.spent_at, '2026-11-28');

    const post = repo.getTimelinePostById(postId);
    assert.ok(post);
    assert.equal(post.status, 'organized');
    const refIds = post.links.filter((l) => l.linkRole === 'referenced').map((l) => l.entryId);
    assert.deepEqual(refIds, [asset1]);
  });
});

describe('4. Fallback states: no_api_key, error + retry, already_running, abort & replaceExistingCreated', () => {
  it('ensures status=pending and returns no_api_key when API key is missing', async () => {
    const { repo } = createSeededRepo();
    const postId = repo.createTimelinePost({
      rawInput: '午饭吃了麻辣烫 28 元',
      occurredDate: '2026-11-28',
      status: 'failed',
    });
    repo.updateTimelinePost(postId, { errorMessage: '历史错误' });

    const outcome = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: false,
    });

    assert.equal(outcome.ok, false);
    if (!outcome.ok) {
      assert.equal(outcome.reason, 'no_api_key');
    }
    const post = repo.getTimelinePostById(postId);
    assert.equal(post?.status, 'pending');
    assert.equal(post?.errorMessage, null);
  });

  it('records failed + errorMessage on AI failure and succeeds on retry', async () => {
    const { repo } = createSeededRepo();
    const postId = repo.createTimelinePost({
      rawInput: '下午买了一杯手冲咖啡 36 元',
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    const first = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      aiRunner: async () => {
        throw new Error('网络超时，请稍后再试');
      },
    });

    assert.equal(first.ok, false);
    if (!first.ok) {
      assert.equal(first.reason, 'error');
      assert.match(first.message ?? '', /网络超时/);
    }
    const failedPost = repo.getTimelinePostById(postId);
    assert.equal(failedPost?.status, 'failed');
    assert.equal(failedPost?.errorMessage, '网络超时，请稍后再试');

    const retry = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      aiRunner: async () => ({
        narrative: '下午买了一杯手冲咖啡，花费 36 元。',
        drafts: [
          {
            librarySlug: 'daily_bills',
            reason: '咖啡消费',
            data: { title: '手冲咖啡', amount: 36, category: '餐饮美食', spent_at: '2026-11-28' },
          },
        ],
        referencedEntryIds: [],
        assistantNote: '已归类到 🧾 消费记录',
      }),
    });

    assert.equal(retry.ok, true);
    const organizedPost = repo.getTimelinePostById(postId);
    assert.equal(organizedPost?.status, 'organized');
    assert.equal(organizedPost?.errorMessage, null);
    assert.equal(organizedPost?.links.length, 1);
  });

  it('prevents duplicate concurrent runs and restores previous non-processing status on abort', async () => {
    const { repo } = createSeededRepo();
    const postId = repo.createTimelinePost({
      rawInput: '正在并发整理测试',
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    let releaseRunner!: () => void;
    const controller = new AbortController();

    const inFlight = organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      signal: controller.signal,
      aiRunner: async (_r, params) => {
        await new Promise<void>((resolve, reject) => {
          releaseRunner = resolve;
          params.signal?.addEventListener(
            'abort',
            () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true }
          );
        });
        return {
          narrative: 'should not commit',
          drafts: [],
          referencedEntryIds: [],
          assistantNote: '',
        };
      },
    });

    // Wait a microtask so organizeTimelinePost enters activePostIds and updates status='processing'
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(isTimelinePostOrganizing(postId), true);
    assert.equal(repo.getTimelinePostById(postId)?.status, 'processing');

    const duplicate = await organizeTimelinePost(repo, postId, { hasApiKeyOverride: true });
    assert.equal(duplicate.ok, false);
    if (!duplicate.ok) {
      assert.equal(duplicate.reason, 'already_running');
    }

    controller.abort();
    const abortedRes = await inFlight;
    assert.equal(abortedRes.ok, false);
    if (!abortedRes.ok) {
      assert.equal(abortedRes.reason, 'aborted');
    }
    assert.equal(isTimelinePostOrganizing(postId), false);
    assert.equal(repo.getTimelinePostById(postId)?.status, 'pending');
    assert.equal(repo.getTimelinePostById(postId)?.errorMessage, null);
    void releaseRunner;
  });

  it('replaces previously created entries on replaceExistingCreated=true while preserving referenced entries', async () => {
    const { repo } = createSeededRepo();
    const existingBook = repo.listHydratedEntries('books')[0];
    assert.ok(existingBook);

    const postId = repo.createTimelinePost({
      rawInput: '午饭 30，也翻了会儿旧书',
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    const first = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      aiRunner: async () => ({
        narrative: '初版：午饭 30 元。',
        drafts: [
          {
            librarySlug: 'daily_bills',
            reason: '初版消费',
            data: { title: '初版午饭', amount: 30, category: '餐饮美食', spent_at: '2026-11-28' },
          },
        ],
        referencedEntryIds: [existingBook.id],
        assistantNote: '已归类到 🧾 消费记录',
      }),
    });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    const oldEntryId = first.createdEntryIds[0];

    const second = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      replaceExistingCreated: true,
      aiRunner: async () => ({
        narrative: '重整理：午饭吃了牛肉面花了 32 元，还翻了会儿书。',
        drafts: [
          {
            librarySlug: 'daily_bills',
            reason: '更正后消费',
            data: { title: '牛肉面午饭', amount: 32, category: '餐饮美食', spent_at: '2026-11-28' },
          },
        ],
        referencedEntryIds: [],
        assistantNote: '已重新归类到 🧾 消费记录',
      }),
    });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    const newEntryId = second.createdEntryIds[0];
    assert.notEqual(newEntryId, oldEntryId);

    // Old created entry deleted; new entry created; referenced book preserved!
    assert.equal(repo.getHydratedEntryById(oldEntryId), null);
    assert.ok(repo.getHydratedEntryById(newEntryId));
    assert.ok(repo.getHydratedEntryById(existingBook.id));

    const updatedPost = repo.getTimelinePostById(postId);
    assert.ok(updatedPost);
    assert.equal(updatedPost.narrative, '重整理：午饭吃了牛肉面花了 32 元，还翻了会儿书。');
    assert.deepEqual(
      updatedPost.links.filter((l) => l.linkRole === 'created').map((l) => l.entryId),
      [newEntryId]
    );
    assert.deepEqual(
      updatedPost.links.filter((l) => l.linkRole === 'referenced').map((l) => l.entryId),
      [existingBook.id]
    );

    // Undoing the re-organization restores the previous organized state & old entry (never 'processing')
    assert.ok(second.snapshotId);
    repo.undoSnapshot(second.snapshotId!);
    const afterUndo = repo.getTimelinePostById(postId);
    assert.equal(afterUndo?.status, 'organized');
    assert.equal(afterUndo?.narrative, '初版：午饭 30 元。');
    assert.ok(repo.getHydratedEntryById(oldEntryId));
    assert.equal(repo.getHydratedEntryById(newEntryId), null);
    assert.ok(repo.getHydratedEntryById(existingBook.id));
  });

  it('excludes prior created entry IDs from prompt & sanitization when replaceExistingCreated=true', async () => {
    const { repo } = createSeededRepo();
    const existingBook = repo.listHydratedEntries('books')[0];
    assert.ok(existingBook);

    const postId = repo.createTimelinePost({
      rawInput: '买了新书《沙丘》并读了 30 分钟到第 40 页',
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    const first = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      aiRunner: async () => ({
        narrative: '买了《沙丘》并读到第 40 页。',
        drafts: [
          {
            librarySlug: 'books',
            reason: '新建书籍',
            data: { book_title: '沙丘', status: '在读' },
          },
          {
            librarySlug: 'reading_logs',
            reason: '阅读进度',
            data: { book: ['@prev:0'], end_page: 40, duration_min: 30, read_date: '2026-11-28' },
          },
        ],
        referencedEntryIds: [existingBook.id],
        assistantNote: '已归类到 📚 阅读书架 · 📝 阅读记录',
      }),
    });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    const [oldBookId, oldLogId] = first.createdEntryIds;

    // Re-organize with replaceExistingCreated=true:
    // 1) verify excludeCatalogEntryIds propagates both prior created IDs (and NOT referenced existingBook)
    // 2) simulate AI erroneously referencing oldBookId in both reading_logs.book and referencedEntryIds
    let receivedExcludedIds: readonly string[] | undefined;
    const second = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      replaceExistingCreated: true,
      aiRunner: async (_repo, params) => {
        receivedExcludedIds = params.excludeCatalogEntryIds;
        return {
          narrative: '重新整理：今晚读《沙丘》到第 40 页。',
          drafts: [
            {
              librarySlug: 'reading_logs',
              reason: '错误引用即将被替换的旧书籍 ID',
              data: {
                book: [oldBookId],
                end_page: 40,
                duration_min: 30,
                read_date: '2026-11-28',
              },
            },
          ],
          referencedEntryIds: [oldBookId, existingBook.id],
          assistantNote: '已归类到 📝 阅读记录',
        };
      },
    });

    assert.ok(receivedExcludedIds);
    assert.equal(receivedExcludedIds.includes(oldBookId), true);
    assert.equal(receivedExcludedIds.includes(oldLogId), true);
    assert.equal(receivedExcludedIds.includes(existingBook.id), false);

    // Must commit cleanly without crashing on deleted oldBookId
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.createdEntryIds.length, 1);

    const newLogId = second.createdEntryIds[0];
    assert.equal(repo.getHydratedEntryById(oldBookId), null);
    assert.equal(repo.getHydratedEntryById(oldLogId), null);
    const hydratedNewLog = repo.getHydratedEntryById(newLogId);
    assert.ok(hydratedNewLog);
    assert.deepEqual(hydratedNewLog.entry.rawData.book, []);

    const postAfter = repo.getTimelinePostById(postId);
    assert.equal(postAfter?.status, 'organized');
    assert.deepEqual(
      postAfter?.links.filter((l) => l.linkRole === 'referenced').map((l) => l.entryId),
      [existingBook.id]
    );
  });

  it('safely falls back on missing local images and passes data URLs through to aiRunner', async () => {
    const { repo } = createSeededRepo();
    const missingImgPostId = repo.createTimelinePost({
      rawInput: '拍了张小票 42 元',
      images: ['images/img_missing_file.jpg'],
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    let seenMissingImage: string | undefined = 'unset';
    const res1 = await organizeTimelinePost(repo, missingImgPostId, {
      hasApiKeyOverride: true,
      aiRunner: async (_repo, params) => {
        seenMissingImage = params.imageBase64DataUrl;
        return {
          narrative: '消费 42 元。',
          drafts: [],
          referencedEntryIds: [],
          assistantNote: '已整理日常记录',
        };
      },
    });
    assert.equal(res1.ok, true);
    assert.equal(seenMissingImage, undefined);

    const dataUrl = 'data:image/jpeg;base64,AAAA';
    const dataImgPostId = repo.createTimelinePost({
      rawInput: '',
      images: [dataUrl],
      occurredDate: '2026-11-28',
      status: 'pending',
    });

    let seenDataUrl: string | undefined;
    const res2 = await organizeTimelinePost(repo, dataImgPostId, {
      hasApiKeyOverride: true,
      aiRunner: async (_repo, params) => {
        seenDataUrl = params.imageBase64DataUrl;
        return {
          narrative: '拍下了一张咖啡小票。',
          drafts: [],
          referencedEntryIds: [],
          assistantNote: '已整理日常记录',
        };
      },
    });
    assert.equal(res2.ok, true);
    assert.equal(seenDataUrl, dataUrl);
  });
});

describe('5. organizePendingTimelinePosts batch flow & foreground de-architect config', () => {
  it('sequentially organizes pending & failed posts, skips already-running & organized posts, and reports progress', async () => {
    const { repo } = createSeededRepo();

    const pPending = repo.createTimelinePost({
      rawInput: '早餐豆浆油条 12 元',
      occurredDate: '2026-11-28',
      status: 'pending',
    });
    const pFailed = repo.createTimelinePost({
      rawInput: '今天天气晴朗心情不错，下班去公园慢跑了半小时',
      occurredDate: '2026-11-27',
      status: 'failed',
    });
    const pRunning = repo.createTimelinePost({
      rawInput: '正在后台执行中的动态',
      occurredDate: '2026-11-26',
      status: 'pending',
    });
    const pAlreadyOrganized = repo.createTimelinePost({
      rawInput: '早已整理好的动态',
      narrative: '早已整理好的动态',
      occurredDate: '2026-11-25',
      status: 'organized',
    });

    let finishRunning!: () => void;
    const runningTask = organizeTimelinePost(repo, pRunning, {
      hasApiKeyOverride: true,
      aiRunner: async () => {
        await new Promise<void>((resolve) => {
          finishRunning = resolve;
        });
        return {
          narrative: '独立任务完成',
          drafts: [],
          referencedEntryIds: [],
          assistantNote: '已整理',
        };
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 10));

    const processedOrder: string[] = [];
    const progressLog: Array<[number, number, string]> = [];

    const batchRes = await organizePendingTimelinePosts(repo, {
      hasApiKeyOverride: true,
      onProgress: (done, total, postId) => {
        progressLog.push([done, total, postId]);
      },
      aiRunner: async (_repo, params) => {
        processedOrder.push(params.text);
        if (params.text.includes('豆浆')) {
          return {
            narrative: '早餐买了豆浆油条，花了 12 元。',
            drafts: [
              {
                librarySlug: 'daily_bills',
                reason: '早餐消费',
                data: { title: '豆浆油条', amount: 12, category: '餐饮美食', spent_at: '2026-11-28' },
              },
            ],
            referencedEntryIds: [],
            assistantNote: '已归类到 🧾 消费记录',
          };
        }
        return {
          narrative: params.text,
          drafts: [
            {
              librarySlug: 'diary',
              reason: '日常心情随笔',
              data: { content: params.text, diary_date: '2026-11-27', mood: '开心' },
            },
          ],
          referencedEntryIds: [],
          assistantNote: '已归类到 ✍️ 日记',
        };
      },
    });

    finishRunning();
    await runningTask;

    assert.equal(batchRes.total, 2);
    assert.equal(batchRes.succeeded, 2);
    assert.equal(batchRes.failed, 0);
    assert.equal(batchRes.aborted, false);
    assert.equal(processedOrder.length, 2);
    assert.deepEqual(progressLog, [
      [1, 2, pPending],
      [2, 2, pFailed],
    ]);

    assert.equal(repo.getTimelinePostById(pPending)?.status, 'organized');
    assert.equal(repo.getTimelinePostById(pFailed)?.status, 'organized');
    assert.equal(repo.getTimelinePostById(pAlreadyOrganized)?.narrative, '早已整理好的动态');

    // Also verify batch stops cleanly on no_api_key
    const pNoKey = repo.createTimelinePost({
      rawInput: '离线动态',
      occurredDate: '2026-11-28',
      status: 'pending',
    });
    const noKeyBatch = await organizePendingTimelinePosts(repo, {
      hasApiKeyOverride: false,
      aiRunner: async () => {
        throw new Error('should never invoke aiRunner without API key');
      },
    });
    assert.equal(noKeyBatch.total, 1);
    assert.equal(noKeyBatch.succeeded, 0);
    assert.equal(noKeyBatch.failed, 1);
    assert.equal(repo.getTimelinePostById(pNoKey)?.status, 'pending');
  });

  it('refuses re-organizing topic_sync posts and skips them in batch organization', async () => {
    const { repo } = createSeededRepo();
    const billsBefore = repo.listHydratedEntries('daily_bills').length;

    const createdBillId = repo.createEntry('daily_bills', {
      title: '同步测试午餐',
      amount: 38,
      category: '餐饮美食',
      pay_account: '微信',
      spent_at: '2026-11-28',
    });
    assert.equal(repo.listHydratedEntries('daily_bills').length, billsBefore + 1);

    const topicSyncPost = repo
      .listTimelinePosts()
      .find((p) => p.source === 'topic_sync' && p.links.some((l) => l.entryId === createdBillId));
    assert.ok(topicSyncPost, 'createEntry must auto-sync a topic_sync timeline post');

    let aiCalled = false;
    const outcome = await organizeTimelinePost(repo, topicSyncPost.id, {
      replaceExistingCreated: true,
      hasApiKeyOverride: true,
      aiRunner: async () => {
        aiCalled = true;
        return {
          narrative: 'should never run',
          drafts: [
            {
              librarySlug: 'daily_bills',
              reason: 'duplicate',
              data: { title: '重复账单', amount: 38, category: '餐饮美食', spent_at: '2026-11-28' },
            },
          ],
          referencedEntryIds: [],
          assistantNote: '',
        };
      },
    });

    assert.equal(outcome.ok, false);
    if (!outcome.ok) {
      assert.equal(outcome.reason, 'error');
      assert.equal(outcome.message, '专题同步动态无需重新智能整理');
    }
    assert.equal(aiCalled, false, 'topic_sync refusal must never call aiRunner');
    assert.equal(
      repo.listHydratedEntries('daily_bills').length,
      billsBefore + 1,
      'topic_sync refusal must not duplicate entries'
    );
    const untouchedPost = repo.getTimelinePostById(topicSyncPost.id);
    assert.equal(untouchedPost?.status, 'organized');
    assert.equal(untouchedPost?.errorMessage, null);

    // Even if a topic_sync post is somehow marked pending, batch organize must skip it
    repo.updateTimelinePost(topicSyncPost.id, { status: 'pending' });
    const batchRes = await organizePendingTimelinePosts(repo, {
      hasApiKeyOverride: true,
      aiRunner: async () => {
        aiCalled = true;
        throw new Error('should not process topic_sync in batch');
      },
    });
    assert.equal(batchRes.total, 0);
    assert.equal(aiCalled, false);
  });

  it('resolves modal scenes strictly to dedicated analyst & architect roles with clean daily copy', () => {
    const { repo } = createSeededRepo();
    const billsLib = repo.getLibraryBySlug('daily_bills')!;
    const legacyCaptureWords = /(随手说|全能管家|随行助理|记一笔)/;

    assert.equal(resolveRoleForScene('stats'), 'analyst');
    const statsHeader = getSceneHeaderConfig('stats');
    assert.equal(statsHeader.roleBadge, '数据分析师');
    assert.doesNotMatch(statsHeader.title, legacyCaptureWords);
    assert.equal(getSceneHeaderConfig('stats', billsLib).title, `问数据 · ${billsLib.name}`);
    assert.doesNotMatch(getSceneInputPlaceholder({ scene: 'stats' }), legacyCaptureWords);
    assert.match(getSceneInputPlaceholder({ scene: 'stats', targetLib: billsLib }), /消费记录/);

    const statsExamples = buildContextualExamples({ scene: 'stats' });
    assert.ok(statsExamples.length >= 3);
    for (const ex of statsExamples) {
      assert.doesNotMatch(ex.tag, legacyCaptureWords);
      assert.doesNotMatch(ex.text, legacyCaptureWords);
    }

    const targetedStatsExamples = buildContextualExamples({ scene: 'stats', targetLib: billsLib });
    assert.ok(targetedStatsExamples.length >= 2);
    assert.ok(targetedStatsExamples.every((ex) => ex.text.includes(billsLib.name)));

    assert.equal(getPrimarySendLabel('analyst'), '开始分析');
    assert.equal(getRoleSafetyHint('analyst'), '仅只读查询本地记录，不会改动数据');

    assert.equal(resolveRoleForScene('settings'), 'architect');
    assert.equal(resolveRoleForScene('topics'), 'architect');
    assert.equal(getSceneHeaderConfig('topics').roleBadge, '分类结构定制师');
    assert.equal(getSceneHeaderConfig('settings').roleBadge, '分类结构定制师');
    assert.equal(getSceneHeaderConfig('settings', billsLib).title, `定制分类 · ${billsLib.name}`);
    assert.equal(getPrimarySendLabel('architect'), '生成方案');
    assert.equal(getRoleSafetyHint('architect'), '先预览分类与字段变更差异，确认后再应用');
    assert.match(getSceneInputPlaceholder({ scene: 'settings', targetLib: billsLib }), /消费记录/);

    const targetedExamples = buildContextualExamples({ scene: 'settings', targetLib: billsLib });
    assert.ok(targetedExamples.length >= 2);
    assert.ok(targetedExamples.every((ex) => ex.text.includes(billsLib.name)));

    const globalSettingsExamples = buildContextualExamples({ scene: 'settings' });
    assert.ok(globalSettingsExamples.some((ex) => ex.text.includes('消费记录')));
    assert.ok(globalSettingsExamples.some((ex) => ex.text.includes('物品与购物')));
  });
});

describe('6. Enabled-only AI Analyst catalog, compact Architect prompt & streamlined capture-drafts', () => {
  it('filters disabled libraries and disabled child libraries out of runAnalystAgent prompts', async () => {
    const { repo } = createSeededRepo();
    repo.installExtensionTemplate('media_vault');
    repo.setLibraryPreferences('media_vault', { isEnabled: false });
    repo.setLibraryPreferences('reading_logs', { isEnabled: false });

    let capturedSystem = '';
    let capturedUser = '';
    const answer = await runAnalystAgent(repo, '统计阅读书架和消费数据', undefined, {
      targetLibrarySlug: 'books',
      toolLoopRunner: async (params) => {
        capturedSystem = String(params.initialMessages[0]?.content ?? '');
        capturedUser = String(params.initialMessages[1]?.content ?? '');
        return {
          finalContent: JSON.stringify({
            markdownInsight: '统计完成。',
          }),
          lastReasoning: '',
        };
      },
    });

    assert.equal(answer.markdownInsight, '统计完成。');
    assert.ok(capturedSystem.includes('v_daily_bills'));
    assert.ok(capturedSystem.includes('v_books'));
    assert.ok(!capturedSystem.includes('v_media_vault'), 'Disabled library must not leak into Analyst catalog');
    assert.ok(!capturedSystem.includes('v_reading_logs'), 'Disabled child library must not leak into Analyst catalog');
    assert.ok(capturedUser.includes('v_books'));
    assert.ok(
      !capturedUser.includes('v_reading_logs'),
      'Disabled child library must not leak into Analyst focusContext'
    );

    // Focusing a disabled targetLibrarySlug must not leak its view into focusContext either
    let disabledFocusUser = '';
    await runAnalystAgent(repo, '查看统计', undefined, {
      targetLibrarySlug: 'media_vault',
      toolLoopRunner: async (params) => {
        disabledFocusUser = String(params.initialMessages[1]?.content ?? '');
        return {
          finalContent: JSON.stringify({ markdownInsight: '无数据。' }),
          lastReasoning: '',
        };
      },
    });
    assert.ok(
      !disabledFocusUser.includes('v_media_vault'),
      'Disabled targetLibrarySlug must not be injected into Analyst focusContext'
    );
  });

  it('feeds full JSON only for enabled libraries + compact summary for disabled libraries in runArchitectAgent', async () => {
    const { repo } = createSeededRepo();
    repo.installExtensionTemplate('media_vault');
    repo.setLibraryPreferences('media_vault', { isEnabled: false });

    const archPrompt = buildArchitectSystemPrompt('{"type":"object"}');
    assert.match(archPrompt, /isEnabled/);
    assert.match(archPrompt, /autoSyncTimeline/);

    let capturedUserMsg = '';
    const plan = await runArchitectAgent(repo, '给消费记录加个备注字段', undefined, {
      chatRunner: async (options) => {
        capturedUserMsg = String(options.messages[1]?.content ?? '');
        return {
          message: {
            role: 'assistant',
            content: JSON.stringify({
              summary: '保持结构不变',
              libraries: [],
              dashboardWidgets: [],
            }),
          },
        };
      },
    });

    assert.equal(plan.summary, '保持结构不变');
    assert.ok(capturedUserMsg.includes('"slug":"daily_bills"'));
    assert.ok(capturedUserMsg.includes('"slug":"media_vault","name":"影视游","isEnabled":false'));
    assert.ok(
      !capturedUserMsg.includes('"work_title"'),
      'Disabled library fields must be omitted from Architect prompt to save tokens'
    );

    // When explicitly targeting a disabled library in Settings, its full fields ARE included for safe editing
    let focusedDisabledMsg = '';
    await runArchitectAgent(repo, '给影视游加一个导演字段', undefined, {
      targetLibrarySlug: 'media_vault',
      chatRunner: async (options) => {
        focusedDisabledMsg = String(options.messages[1]?.content ?? '');
        return {
          message: {
            role: 'assistant',
            content: JSON.stringify({
              summary: 'ok',
              libraries: [],
              dashboardWidgets: [],
            }),
          },
        };
      },
    });
    assert.ok(focusedDisabledMsg.includes('"work_title"'));
  });

  it('supports lean @prev/@draft normalization, relation resolution, and atomic commit payload resolution', () => {
    const { repo } = createSeededRepo();
    const libMap = new Map(repo.listLibraries().map((l) => [l.slug, l]));
    const existingBook = repo.listHydratedEntries('books')[0];
    assert.ok(existingBook);

    assert.equal(isBatchRefToken('@prev:0'), true);
    assert.equal(isBatchRefToken(' @draft:dft_1 '), true);
    assert.equal(isBatchRefToken(existingBook.id), false);
    assert.deepEqual(parseBatchRefToken('@prev:2'), { kind: 'prev', index: 2, raw: '@prev:2' });
    assert.deepEqual(parseBatchRefToken('@prev:abc'), { kind: 'malformed', raw: '@prev:abc' });
    assert.deepEqual(parseBatchRefToken('@draft:'), { kind: 'malformed', raw: '@draft:' });
    assert.deepEqual(extractRelationTokens(` ${existingBook.id}, @prev:0 `), [
      existingBook.id,
      '@prev:0',
    ]);

    const normalized = normalizeCaptureDrafts(
      [
        {
          librarySlug: 'books',
          reason: '新书',
          data: { book_title: '精简草稿测试书', status: '在读' },
        },
        {
          librarySlug: 'reading_logs',
          reason: '关联新书',
          data: { book: [' @prev:0 '], read_date: '2026-11-28', end_page: 12 },
        },
        {
          librarySlug: 'reading_logs',
          reason: '关联已有书',
          data: { book: [existingBook.id], read_date: '2026-11-28', end_page: 20 },
        },
      ],
      libMap
    );

    const bookDraftToken = makeDraftRefToken(normalized[0].draftId);
    assert.deepEqual(normalized[1].data.book, [bookDraftToken]);
    assert.deepEqual(collectReferencedExistingEntryIds(normalized, libMap), [existingBook.id]);

    const priorTargets = [
      { draftId: normalized[0].draftId, librarySlug: 'books', createdEntryId: 'ent_new_book_1' },
    ];
    const resolvedBatch = resolveRelationToken(bookDraftToken, {
      priorDrafts: priorTargets,
      expectedLibrarySlug: 'books',
    });
    assert.equal(resolvedBatch.ok, true);
    if (resolvedBatch.ok && resolvedBatch.kind === 'batch') {
      assert.equal(resolvedBatch.target.createdEntryId, 'ent_new_book_1');
    }

    const missingExisting = resolveRelationToken('ent_missing_404', {
      priorDrafts: priorTargets,
      expectedLibrarySlug: 'books',
      existingEntryLibraryById: new Map([[existingBook.id, 'books']]),
    });
    assert.equal(missingExisting.ok, false);
    if (!missingExisting.ok) {
      assert.equal(missingExisting.reason, 'missing_entry');
    }

    const readingLogsLib = libMap.get('reading_logs')!;
    const resolvedPayload = resolveDraftDataForCommit(normalized[1], readingLogsLib, priorTargets);
    assert.deepEqual(resolvedPayload.book, ['ent_new_book_1']);
  });
});

describe('日常记录正文编辑与并发整理保护 (Edit Narrative & In-Flight Organize Guard)', () => {
  it('按日期分页查询在修改正文后立即返回最新 narrative，且递增订阅版本号', () => {
    const { repo } = createSeededRepo();
    let revision = 0;
    const unsub = repo.subscribe(() => {
      revision += 1;
    });

    const postId = repo.createTimelinePost({
      rawInput: '晚上吃了豚骨拉面',
      narrative: '晚上吃了豚骨拉面',
      occurredDate: '2026-11-29',
      status: 'organized',
      source: 'timeline',
    });

    const beforeEdit = repo.listTimelinePosts({ occurredDate: '2026-11-29', limit: 200 });
    assert.equal(beforeEdit.find((p) => p.id === postId)?.narrative, '晚上吃了豚骨拉面');
    const revBefore = revision;

    repo.updateTimelinePost(postId, {
      narrative: '晚上吃了豚骨拉面，加了一颗溏心蛋',
      occurredDate: '2026-11-29',
      images: [],
    });

    assert.ok(revision > revBefore, '修改正文后必须触发订阅通知并递增版本号');
    const afterEdit = repo.listTimelinePosts({ occurredDate: '2026-11-29', limit: 200 });
    assert.equal(
      afterEdit.find((p) => p.id === postId)?.narrative,
      '晚上吃了豚骨拉面，加了一颗溏心蛋'
    );
    unsub();
  });

  it('AI 后台整理进行中若用户手动编辑了正文与日期，落库时保留用户手动修改而不被旧 AI 结果覆盖', async () => {
    const { repo } = createSeededRepo();
    const postId = repo.createTimelinePost({
      rawInput: '午饭简餐 28 元',
      narrative: '午饭简餐 28 元',
      occurredDate: '2026-11-29',
      status: 'pending',
      source: 'timeline',
    });

    const outcome = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      aiRunner: async () => {
        // 模拟 AI 请求飞行途中，用户在弹窗中手动改了正文和发生日期并点击保存
        repo.updateTimelinePost(postId, {
          narrative: '午饭和同事吃轻食沙拉 28 元',
          occurredDate: '2026-11-28',
          images: [],
        });

        return {
          narrative: 'AI 根据旧输入润色的午饭简餐 28 元',
          occurredDate: '2026-11-29',
          assistantNote: '已归类到账单',
          referencedEntryIds: [],
          drafts: [
            {
              librarySlug: 'daily_bills',
              reason: '餐饮支出',
              data: {
                title: '午饭简餐',
                amount: 28,
                category: '餐饮美食',
                spent_at: '2026-11-29',
              },
            },
          ],
        };
      },
    });

    assert.equal(outcome.ok, true);
    if (outcome.ok) {
      // 用户在飞行途中手动修改了日期，不视作 AI 跨日迁移
      assert.equal(outcome.movedToDate, null);
      assert.equal(outcome.occurredDate, '2026-11-28');
    }
    const updatedPost = repo.getTimelinePostById(postId)!;
    assert.equal(updatedPost.status, 'organized');
    assert.equal(updatedPost.narrative, '午饭和同事吃轻食沙拉 28 元');
    assert.equal(updatedPost.occurredDate, '2026-11-28');
    assert.equal(updatedPost.links.length, 1);
  });

  it('AI 识别到跨日业务日期时返回 movedToDate；重新整理已编辑正文时透传 currentNarrative', async () => {
    const { repo } = createSeededRepo();
    const postId = repo.createTimelinePost({
      rawInput: '昨天午饭拉面 25 元',
      narrative: '昨天午饭拉面 25 元',
      occurredDate: '2026-11-29',
      status: 'pending',
      source: 'timeline',
    });

    const first = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      aiRunner: async () => ({
        narrative: '昨天午饭吃了拉面，花了 25 元。',
        occurredDate: '2026-11-28',
        assistantNote: '已归类到 🧾 消费记录',
        referencedEntryIds: [],
        drafts: [
          {
            librarySlug: 'daily_bills',
            reason: '餐饮支出',
            data: { title: '拉面', amount: 25, category: '餐饮美食', spent_at: '2026-11-28' },
          },
        ],
      }),
    });

    assert.equal(first.ok, true);
    if (first.ok) {
      assert.equal(first.occurredDate, '2026-11-28');
      assert.equal(first.movedToDate, '2026-11-28');
    }

    // 用户手动订正已整理记录的正文后，点击「重新整理」应将最新正文作为 currentNarrative 传给 AI
    repo.updateTimelinePost(postId, {
      narrative: '昨天午饭吃了牛肉拉面，实际花了 35 元。',
    });

    let seenRawText = '';
    let seenCurrentNarrative: string | undefined;
    const second = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      replaceExistingCreated: true,
      aiRunner: async (_r, params) => {
        seenRawText = params.text;
        seenCurrentNarrative = params.currentNarrative;
        return {
          narrative: '昨天午饭吃了牛肉拉面，实际花了 35 元。',
          assistantNote: '已重新归类到 🧾 消费记录',
          referencedEntryIds: [],
          drafts: [
            {
              librarySlug: 'daily_bills',
              reason: '订正后餐饮支出',
              data: { title: '牛肉拉面', amount: 35, category: '餐饮美食', spent_at: '2026-11-28' },
            },
          ],
        };
      },
    });

    assert.equal(second.ok, true);
    assert.equal(seenRawText, '昨天午饭拉面 25 元');
    assert.equal(seenCurrentNarrative, '昨天午饭吃了牛肉拉面，实际花了 35 元。');
    if (second.ok) {
      assert.equal(second.movedToDate, null);
      assert.equal(second.occurredDate, '2026-11-28');
    }
  });

  it('支持表级 aiPrompt、字段级 aiHint、autoOrganize 禁建草稿拦截、Architect 撤销还原与 v2->v3 平滑升级补齐', async () => {
    const { repo, driver } = createSeededRepo();

    // 1. 新建静态参考库（autoOrganize: false）+ 关联业务库（带 aiPrompt 与 aiHint）
    repo.upsertLibrary({
      slug: 'coffee_roasters',
      name: '咖啡烘焙商字典',
      description: '常买咖啡豆烘焙品牌名录',
      aiPrompt: '纯参考名录，仅供咖啡品鉴记录引用',
      icon: '🏷️',
      color: 'amber',
      autoOrganize: false,
      fields: [{ key: 'roaster_name', label: '品牌名', type: 'text', required: true }],
      views: {
        card: { titleFieldKey: 'roaster_name', footerMetricKeys: [], sortDir: 'desc', highlightRules: [] },
      },
    });
    const roasterId = repo.createEntry(
      'coffee_roasters',
      { roaster_name: 'Manner 精品烘焙' },
      { skipTimelineSync: true }
    );

    const planSnapId = repo.applyArchitectPlan({
      summary: '新建咖啡豆品鉴',
      libraries: [
        {
          slug: 'coffee_notes',
          name: '咖啡品鉴',
          description: '手冲与豆单风味记录',
          aiPrompt: '仅在记录精品手冲或咖啡豆风味时归入；普通连锁外卖拿铁不归入本表。',
          icon: '☕',
          color: 'amber',
          autoOrganize: true,
          fields: [
            { key: 'bean_name', label: '豆子名称', type: 'text', required: true },
            {
              key: 'roaster',
              label: '烘焙商',
              type: 'relation',
              required: false,
              aiHint: '匹配已有烘焙商 ID，不确定时留空',
              relationConfig: { targetLibrarySlug: 'coffee_roasters', allowMultiple: false },
            },
            {
              key: 'score',
              label: '风味评分',
              type: 'rating',
              required: false,
              aiHint: '未明确打分时留空，不要编造星级',
            },
          ],
          views: {
            card: { titleFieldKey: 'bean_name', footerMetricKeys: ['score'], sortDir: 'desc', highlightRules: [] },
          },
        },
      ],
      dashboardWidgets: [],
    });

    const catalog = buildDatabaseCatalogPrompt(repo.getLibraryCatalogItems(true, { enabledOnly: true }));
    assert.match(catalog, /coffee_roasters.*\[仅允许关联引用已有条目，禁止新建草稿\]/);
    assert.match(catalog, /AI 规则: 仅在记录精品手冲或咖啡豆风味时归入/);
    assert.match(catalog, /\[AI提示:未明确打分时留空，不要编造星级\]/);

    // 2. 若 AI 误向 autoOrganize=false 的表输出新草稿，清洗层拦截该草稿，但允许引用其中已有条目
    const postId = repo.createTimelinePost({
      rawInput: '手冲了一杯耶加雪菲，柑橘茉莉香很干净',
      occurredDate: '2026-11-29',
      status: 'pending',
    });
    const orgRes = await organizeTimelinePost(repo, postId, {
      hasApiKeyOverride: true,
      aiRunner: async () => ({
        narrative: '手冲了一杯耶加雪菲，柑橘与茉莉香气干净明亮。',
        assistantNote: '已归类到 ☕ 咖啡品鉴',
        referencedEntryIds: [roasterId],
        drafts: [
          {
            librarySlug: 'coffee_roasters',
            reason: '误尝试向静态库新建记录',
            data: { roaster_name: '不该被创建的烘焙商' },
          },
          {
            librarySlug: 'coffee_notes',
            reason: '精品手冲记录',
            data: { bean_name: '耶加雪菲 水洗', roaster: [roasterId] },
          },
        ],
      }),
    });
    assert.equal(orgRes.ok, true);
    assert.equal(repo.listHydratedEntries('coffee_roasters').length, 1, 'autoOrganize=false 库不可被自动新建条目');
    const createdCoffeeNotes = repo.listHydratedEntries('coffee_notes');
    assert.equal(createdCoffeeNotes.length, 1);
    assert.equal(createdCoffeeNotes[0].forwardLinks.roaster?.[0]?.id, roasterId);

    // 3. Architect 修改并撤销时完整还原 aiPrompt 与 autoOrganize
    const updateSnapId = repo.applyArchitectPlan({
      summary: '修改烘焙商字典规则',
      libraries: [
        {
          slug: 'coffee_roasters',
          name: '咖啡烘焙商字典',
          description: '常买咖啡豆烘焙品牌名录',
          aiPrompt: '允许自动新增烘焙商',
          icon: '🏷️',
          color: 'amber',
          autoOrganize: true,
          fields: [{ key: 'roaster_name', label: '品牌名', type: 'text', required: true }],
          views: {
            card: { titleFieldKey: 'roaster_name', footerMetricKeys: [], sortDir: 'desc', highlightRules: [] },
          },
        },
      ],
      dashboardWidgets: [],
    });
    assert.equal(repo.getLibraryBySlug('coffee_roasters')?.autoOrganize, true);
    assert.equal(repo.getLibraryBySlug('coffee_roasters')?.aiPrompt, '允许自动新增烘焙商');

    repo.undoSnapshot(updateSnapId);
    assert.equal(repo.getLibraryBySlug('coffee_roasters')?.autoOrganize, false);
    assert.equal(repo.getLibraryBySlug('coffee_roasters')?.aiPrompt, '纯参考名录，仅供咖啡品鉴记录引用');
    void planSnapId;

    // 4. 模拟旧版 v2 数据库（user_version = 2 且内置库 ai_prompt 为空）重新实例化 OmniRepository 自动补齐默认模板规则
    driver.runSync("UPDATE libraries SET ai_prompt = '' WHERE slug = 'diary'");
    driver.execSync('PRAGMA user_version = 2;');
    const upgradedRepo = new OmniRepository(driver);
    assert.match(upgradedRepo.getLibraryBySlug('diary')?.aiPrompt ?? '', /个人情绪抒发/);
  });
});
