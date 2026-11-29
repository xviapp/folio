import { isAbortError } from '@/ai/deepseek-client';
import type { TimelineOrganizeResult } from '@/ai/schemas';
import type { LibraryRecord, TimelinePostStatus } from '@/db/models';
import type { OmniRepository } from '@/db/repository';
import {
  collectReferencedExistingEntryIds,
  extractRelationTokens,
  isBatchRefToken,
  normalizeCaptureDrafts,
  resolveRelationToken,
  type ManagedCaptureDraft,
  type PriorDraftTarget,
} from '@/engine/capture-drafts';
import { buildEntryPayloadValidator } from '@/schema/field-defs';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const activePostIds = new Set<string>();

export interface TimelineOrganizeRunnerParams {
  text: string;
  /** 重新整理时若用户已手动编辑过正文，附加当前正文以便 AI 以最新事实为准 */
  currentNarrative?: string;
  imageBase64DataUrl?: string;
  occurredDateHint?: string;
  /** 重新整理（replaceExistingCreated）时待替换的旧条目 ID，需从目录候选中剔除避免模型误引用 */
  excludeCatalogEntryIds?: readonly string[];
  useWebSearch?: boolean;
  signal?: AbortSignal;
}

export type TimelineOrganizeAiRunner = (
  repo: OmniRepository,
  params: TimelineOrganizeRunnerParams,
  onProgress?: (msg: string) => void
) => Promise<TimelineOrganizeResult>;

export interface OrganizeTimelinePostOptions {
  /** 重新整理时设为 true：先替换该动态此前 created 的专题条目，保留 referenced 引用 */
  replaceExistingCreated?: boolean;
  useWebSearch?: boolean;
  signal?: AbortSignal;
  onProgress?: (msg: string) => void;
  /** 可注入自定义 AI 执行函数（供单测确定性验证） */
  aiRunner?: TimelineOrganizeAiRunner;
  /** 可覆盖 API Key 存在性检测（供单测确定性验证） */
  hasApiKeyOverride?: boolean;
  /** 可注入图片压缩准备函数（供单测覆盖图片压缩逻辑） */
  prepareImageDataUrl?: (storedImage: string) => Promise<string | undefined>;
}

export type OrganizeTimelinePostOutcome =
  | {
      ok: true;
      postId: string;
      createdEntryIds: string[];
      snapshotId: string | null;
      assistantNote: string;
      summaryLabels: string[];
      occurredDate: string;
      /** 当 AI 识别到跨日业务日期（如“昨天”）并将动态移至其他日期时返回目标日期 */
      movedToDate: string | null;
    }
  | {
      ok: false;
      postId: string;
      reason: 'not_found' | 'already_running' | 'no_api_key' | 'aborted' | 'error';
      message?: string;
    };

export interface OrganizePendingTimelinePostsOptions {
  useWebSearch?: boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, currentPostId: string) => void;
  onPostStart?: (postId: string) => void;
  onPostFinish?: (postId: string, outcome: OrganizeTimelinePostOutcome) => void;
  aiRunner?: TimelineOrganizeAiRunner;
  hasApiKeyOverride?: boolean;
  prepareImageDataUrl?: (storedImage: string) => Promise<string | undefined>;
}

export interface OrganizePendingTimelinePostsResult {
  total: number;
  succeeded: number;
  failed: number;
  skipped: number;
  aborted: boolean;
  outcomes: OrganizeTimelinePostOutcome[];
}

export function isTimelinePostOrganizing(postId: string): boolean {
  return activePostIds.has(postId);
}

function createAbortError(): Error {
  const err = new Error('已取消整理');
  err.name = 'AbortError';
  return err;
}

async function resolveHasApiKey(override?: boolean): Promise<boolean> {
  if (override !== undefined) return override;
  const { getDeepSeekApiKey } = await import('@/ai/settings-store');
  return Boolean(await getDeepSeekApiKey());
}

async function prepareFirstPostImage(
  images: readonly string[],
  customPrepare?: (storedImage: string) => Promise<string | undefined>
): Promise<string | undefined> {
  const first = images.find((img) => Boolean(img?.trim()))?.trim();
  if (!first) return undefined;

  if (customPrepare) {
    try {
      return await customPrepare(first);
    } catch {
      return first.startsWith('data:image/') ? first : undefined;
    }
  }

  try {
    const { compressImageForAiVision, resolveImageUri } = await import('@/engine/image-storage');
    const uri = resolveImageUri(first);
    if (!uri) {
      return first.startsWith('data:image/') ? first : undefined;
    }
    const compressed = await compressImageForAiVision({ uri });
    if (
      compressed &&
      (compressed.startsWith('data:image/') ||
        compressed.startsWith('http://') ||
        compressed.startsWith('https://'))
    ) {
      return compressed;
    }
    return first.startsWith('data:image/') ? first : undefined;
  } catch {
    return first.startsWith('data:image/') ? first : undefined;
  }
}

/**
 * 清洗并验证 AI 返回的多条草稿：
 * 1. 先按原始数组顺序将 `@prev:<idx>` 转为稳定 `@draft:<draftId>`，避免丢弃前序无效草稿后错位；
 * 2. 过滤掉不存在或已停用的专题 slug；
 * 3. 对每个关联字段仅保留指向有效前序草稿或真实存在且属于目标专题的已有条目 ID，自动裁剪超限单选；
 * 4. 补齐缺失的必填日期字段，并用各专题 Zod 校验器过滤无法入库的残缺草稿，确保自动落盘永不因 AI 幻觉崩溃。
 */
function sanitizeDraftsForAutoCommit(
  repo: OmniRepository,
  rawDrafts: TimelineOrganizeResult['drafts'],
  enabledLibMap: ReadonlyMap<string, LibraryRecord>,
  defaultDate: string,
  excludedExistingEntryIds?: ReadonlySet<string>
): { drafts: ManagedCaptureDraft[]; droppedCount: number } {
  if (rawDrafts.length === 0) {
    return { drafts: [], droppedCount: 0 };
  }

  // 先在完整草稿序列上执行 @prev -> @draft 绑定，确保删除无效/停用草稿后后续有效引用不漂移
  const normalizedAll = normalizeCaptureDrafts(rawDrafts, enabledLibMap);

  const enabledCandidates = normalizedAll.filter((d) => {
    const lib = enabledLibMap.get(d.librarySlug);
    return Boolean(lib && lib.autoOrganize !== false);
  });
  const candidateExistingIds = collectReferencedExistingEntryIds(enabledCandidates, enabledLibMap);
  const existingSummaryMap =
    candidateExistingIds.length > 0
      ? repo.getEntrySummaryMap(candidateExistingIds)
      : new Map<string, { title: string; librarySlug: string }>();
  const existingEntryLibraryById = new Map<string, string>();
  for (const [id, info] of existingSummaryMap.entries()) {
    if (excludedExistingEntryIds?.has(id)) continue;
    existingEntryLibraryById.set(id, info.librarySlug);
  }

  const sanitized: ManagedCaptureDraft[] = [];
  const acceptedPriorDrafts: PriorDraftTarget[] = [];

  for (const draft of enabledCandidates) {
    const lib = enabledLibMap.get(draft.librarySlug);
    if (!lib) continue;

    const cleanData: Record<string, unknown> = {};
    let requiredRelationMissing = false;

    for (const field of lib.fields) {
      if (field.type === 'rollup' || field.type === 'formula') {
        continue;
      }

      const rawVal = draft.data[field.key];

      if (field.type === 'relation') {
        const rawTokens = Array.from(new Set(extractRelationTokens(rawVal)));
        const validTokens: string[] = [];

        for (const token of rawTokens) {
          const res = resolveRelationToken(token, {
            priorDrafts: acceptedPriorDrafts,
            expectedLibrarySlug: field.relationConfig?.targetLibrarySlug,
            existingEntryLibraryById,
          });
          if (res.ok) {
            validTokens.push(token);
            if (field.relationConfig?.allowMultiple === false) {
              break;
            }
          }
        }

        if (field.required && validTokens.length === 0) {
          requiredRelationMissing = true;
          break;
        }
        cleanData[field.key] = validTokens;
        continue;
      }

      if (field.type === 'date') {
        const strVal = typeof rawVal === 'string' ? rawVal.trim() : '';
        if (strVal) {
          cleanData[field.key] = strVal;
        } else if (field.required) {
          cleanData[field.key] = defaultDate;
        }
        continue;
      }

      if (field.type === 'number' || field.type === 'currency' || field.type === 'rating') {
        if (rawVal === '' || rawVal === null || rawVal === undefined) {
          continue;
        }
        const num = Number(rawVal);
        if (Number.isFinite(num)) {
          cleanData[field.key] = num;
        } else if (field.required) {
          cleanData[field.key] = rawVal;
        }
        continue;
      }

      if (rawVal !== undefined && rawVal !== null) {
        cleanData[field.key] = rawVal;
      }
    }

    if (requiredRelationMissing) {
      continue;
    }

    const validator = buildEntryPayloadValidator(lib.fields);
    const parsed = validator.safeParse(cleanData);
    if (!parsed.success) {
      continue;
    }

    const cleanDraft: ManagedCaptureDraft = {
      ...draft,
      data: cleanData,
    };
    sanitized.push(cleanDraft);
    acceptedPriorDrafts.push({
      draftId: cleanDraft.draftId,
      librarySlug: cleanDraft.librarySlug,
    });
  }

  return {
    drafts: sanitized,
    droppedCount: rawDrafts.length - sanitized.length,
  };
}

function sanitizeReferencedEntryIds(
  repo: OmniRepository,
  rawIds: readonly string[] | undefined,
  excludedExistingEntryIds?: ReadonlySet<string>
): string[] {
  if (!rawIds || rawIds.length === 0) return [];
  const candidates = Array.from(
    new Set(
      rawIds
        .map((id) => String(id ?? '').trim())
        .filter(
          (id) => Boolean(id) && !isBatchRefToken(id) && !excludedExistingEntryIds?.has(id)
        )
    )
  );
  if (candidates.length === 0) return [];
  const existingMap = repo.getEntrySummaryMap(candidates);
  return candidates.filter((id) => existingMap.has(id));
}

function buildSummaryLabels(
  drafts: readonly ManagedCaptureDraft[],
  libMap: ReadonlyMap<string, LibraryRecord>
): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const d of drafts) {
    if (seen.has(d.librarySlug)) continue;
    seen.add(d.librarySlug);
    const lib = libMap.get(d.librarySlug);
    labels.push(lib ? `${lib.icon} ${lib.name}` : d.librarySlug);
  }
  return labels;
}

/**
 * 后台单条日常动态自动整理引擎：
 * 并发防重 -> 校验 API Key -> processing -> 图片压缩 -> 单次 AI 整理 -> 强清洗草稿与引用 -> 原子落盘 -> 异常回落。
 */
export async function organizeTimelinePost(
  repo: OmniRepository,
  postId: string,
  options?: OrganizeTimelinePostOptions
): Promise<OrganizeTimelinePostOutcome> {
  if (activePostIds.has(postId)) {
    return {
      ok: false,
      postId,
      reason: 'already_running',
      message: '该日常记录正在整理中',
    };
  }

  const post = repo.getTimelinePostById(postId);
  if (!post) {
    return {
      ok: false,
      postId,
      reason: 'not_found',
      message: '日常记录不存在',
    };
  }

  if (post.source === 'topic_sync') {
    return {
      ok: false,
      postId,
      reason: 'error',
      message: '专题同步动态无需重新智能整理',
    };
  }

  if (options?.signal?.aborted) {
    return {
      ok: false,
      postId,
      reason: 'aborted',
      message: '已取消整理',
    };
  }

  const hasApiKey = await resolveHasApiKey(options?.hasApiKeyOverride);
  if (!hasApiKey) {
    if (post.status !== 'pending' || post.errorMessage !== null) {
      repo.updateTimelinePost(postId, { status: 'pending', errorMessage: null });
    }
    return {
      ok: false,
      postId,
      reason: 'no_api_key',
      message: '未配置 DeepSeek API Key，已保留为待整理',
    };
  }

  const fallbackStatusOnAbort: TimelinePostStatus =
    post.status === 'organized' || post.status === 'failed' ? post.status : 'pending';
  const previousErrorMessage = post.errorMessage;
  const initialNarrative = post.narrative;
  const initialOccurredDate = post.occurredDate;

  activePostIds.add(postId);
  try {
    repo.updateTimelinePost(postId, { status: 'processing', errorMessage: null });

    const imageBase64DataUrl = await prepareFirstPostImage(
      post.images,
      options?.prepareImageDataUrl
    );
    if (options?.signal?.aborted) {
      throw createAbortError();
    }

    const aiRunner: TimelineOrganizeAiRunner =
      options?.aiRunner ?? (await import('@/ai/agents')).runTimelineOrganizeAgent;

    const priorCreatedIdsForPrompt = options?.replaceExistingCreated
      ? Array.from(
          new Set(
            post.links
              .filter((l) => l.linkRole === 'created')
              .map((l) => l.entryId)
              .filter(Boolean)
          )
        )
      : [];

    const rawTextForAi = post.rawInput.trim() || post.narrative.trim();
    const currentNarrativeForAi =
      options?.replaceExistingCreated &&
      post.rawInput.trim() &&
      post.narrative.trim() &&
      post.narrative.trim() !== post.rawInput.trim()
        ? post.narrative.trim()
        : undefined;

    const aiResult = await aiRunner(
      repo,
      {
        text: rawTextForAi,
        currentNarrative: currentNarrativeForAi,
        imageBase64DataUrl,
        occurredDateHint: post.occurredDate,
        excludeCatalogEntryIds:
          priorCreatedIdsForPrompt.length > 0 ? priorCreatedIdsForPrompt : undefined,
        useWebSearch: options?.useWebSearch,
        signal: options?.signal,
      },
      options?.onProgress
    );

    if (options?.signal?.aborted) {
      throw createAbortError();
    }

    const latestPost = repo.getTimelinePostById(postId);
    if (!latestPost) {
      return {
        ok: false,
        postId,
        reason: 'not_found',
        message: '日常记录已被删除',
      };
    }

    const enabledLibMap = new Map(
      repo
        .listLibraries()
        .filter((l) => l.isEnabled)
        .map((l) => [l.slug, l])
    );

    // 重新整理时 applyTimelineOrganization 会先删除 latestPost 原先 created 的条目，清洗阶段必须同步剔除这些即将失效的 ID
    const excludedExistingEntryIds = options?.replaceExistingCreated
      ? new Set(
          latestPost.links
            .filter((l) => l.linkRole === 'created')
            .map((l) => l.entryId)
            .filter(Boolean)
        )
      : undefined;

    const userEditedDateDuringRun = latestPost.occurredDate !== initialOccurredDate;
    const occurredDate = userEditedDateDuringRun
      ? undefined
      : aiResult.occurredDate && ISO_DATE_RE.test(aiResult.occurredDate.trim())
        ? aiResult.occurredDate.trim()
        : undefined;
    const effectiveDate = occurredDate ?? latestPost.occurredDate;

    const { drafts: sanitizedDrafts, droppedCount } = sanitizeDraftsForAutoCommit(
      repo,
      aiResult.drafts ?? [],
      enabledLibMap,
      effectiveDate,
      excludedExistingEntryIds
    );
    const validReferencedIds = sanitizeReferencedEntryIds(
      repo,
      aiResult.referencedEntryIds,
      excludedExistingEntryIds
    );

    const userEditedNarrativeDuringRun =
      latestPost.narrative !== initialNarrative && Boolean(latestPost.narrative.trim());
    const narrative = userEditedNarrativeDuringRun
      ? latestPost.narrative.trim()
      : aiResult.narrative.trim() ||
        latestPost.rawInput.trim() ||
        latestPost.narrative.trim() ||
        '日常记录';
    const summaryLabels = buildSummaryLabels(sanitizedDrafts, enabledLibMap);

    const fallbackNote =
      summaryLabels.length > 0 ? `已归类到 ${summaryLabels.join(' · ')}` : '已整理日常记录';
    const assistantNote =
      droppedCount > 0
        ? fallbackNote
        : aiResult.assistantNote.trim() || fallbackNote;
    const snapshotNote =
      summaryLabels.length > 0
        ? `AI 整理日常 · ${summaryLabels.join(' / ')}`
        : 'AI 整理日常记录';

    // 先将状态从 processing 还原为整理前的真实状态，确保 applyTimelineOrganization 写入的撤销快照不会记录到 processing 中间态
    repo.updateTimelinePost(postId, {
      status: fallbackStatusOnAbort,
      errorMessage: fallbackStatusOnAbort === 'failed' ? previousErrorMessage : null,
    });

    const applied = repo.applyTimelineOrganization(postId, {
      narrative,
      occurredDate,
      drafts: sanitizedDrafts,
      referencedEntryIds: validReferencedIds,
      replaceExistingCreated: options?.replaceExistingCreated,
      snapshotNote,
    });

    const movedToDate =
      !userEditedDateDuringRun && occurredDate && occurredDate !== initialOccurredDate
        ? occurredDate
        : null;

    return {
      ok: true,
      postId,
      createdEntryIds: applied.createdEntryIds,
      snapshotId: applied.snapshotId,
      assistantNote,
      summaryLabels,
      occurredDate: effectiveDate,
      movedToDate,
    };
  } catch (err) {
    if (isAbortError(err) || options?.signal?.aborted) {
      if (repo.getTimelinePostById(postId)) {
        repo.updateTimelinePost(postId, {
          status: fallbackStatusOnAbort,
          errorMessage: fallbackStatusOnAbort === 'failed' ? previousErrorMessage : null,
        });
      }
      return {
        ok: false,
        postId,
        reason: 'aborted',
        message: '已取消整理',
      };
    }

    const message = err instanceof Error ? err.message : String(err);
    if (repo.getTimelinePostById(postId)) {
      repo.updateTimelinePost(postId, {
        status: 'failed',
        errorMessage: message,
      });
    }
    return {
      ok: false,
      postId,
      reason: 'error',
      message,
    };
  } finally {
    activePostIds.delete(postId);
  }
}

/**
 * 顺序批量整理所有待整理（pending）与整理失败（failed）的日常动态，跳过已在运行中的任务。
 */
export async function organizePendingTimelinePosts(
  repo: OmniRepository,
  options?: OrganizePendingTimelinePostsOptions
): Promise<OrganizePendingTimelinePostsResult> {
  const pendingPosts = repo.listTimelinePosts({ status: 'pending' });
  const failedPosts = repo.listTimelinePosts({ status: 'failed' });

  const seen = new Set<string>();
  const targetPostIds: string[] = [];
  for (const post of [...pendingPosts, ...failedPosts]) {
    if (post.source === 'topic_sync') continue;
    if (seen.has(post.id) || activePostIds.has(post.id)) continue;
    seen.add(post.id);
    targetPostIds.push(post.id);
  }

  const total = targetPostIds.length;
  const outcomes: OrganizeTimelinePostOutcome[] = [];
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  let aborted = false;

  for (let i = 0; i < targetPostIds.length; i += 1) {
    const postId = targetPostIds[i];
    if (options?.signal?.aborted) {
      aborted = true;
      break;
    }

    options?.onPostStart?.(postId);
    const outcome = await organizeTimelinePost(repo, postId, {
      useWebSearch: options?.useWebSearch,
      signal: options?.signal,
      aiRunner: options?.aiRunner,
      hasApiKeyOverride: options?.hasApiKeyOverride,
      prepareImageDataUrl: options?.prepareImageDataUrl,
    });
    options?.onPostFinish?.(postId, outcome);
    outcomes.push(outcome);

    if (outcome.ok) {
      succeeded += 1;
    } else if (outcome.reason === 'already_running' || outcome.reason === 'not_found') {
      skipped += 1;
    } else if (outcome.reason === 'aborted') {
      aborted = true;
      options?.onProgress?.(i + 1, total, postId);
      break;
    } else if (outcome.reason === 'no_api_key') {
      failed += 1;
      options?.onProgress?.(i + 1, total, postId);
      break;
    } else {
      failed += 1;
    }

    options?.onProgress?.(i + 1, total, postId);
  }

  return {
    total,
    succeeded,
    failed,
    skipped,
    aborted,
    outcomes,
  };
}
