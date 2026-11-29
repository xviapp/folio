import type { DraftEntryItem } from '@/ai/schemas';
import type { LibraryRecord } from '@/db/models';
import { createId } from '@/engine/id';
import { normalizeRelationValueList } from '@/schema/field-defs';

export const PREV_REF_PREFIX = '@prev:';
export const DRAFT_REF_PREFIX = '@draft:';

export interface CommitDraftEntryItem extends DraftEntryItem {
  draftId?: string;
}

export interface ManagedCaptureDraft extends DraftEntryItem {
  draftId: string;
}

export type ParsedBatchRef =
  | { kind: 'draft'; draftId: string; raw: string }
  | { kind: 'prev'; index: number; raw: string }
  | { kind: 'malformed'; raw: string };

export interface PriorDraftTarget {
  draftId?: string;
  librarySlug: string;
  createdEntryId?: string;
}

export type RelationTokenResolution =
  | { ok: true; kind: 'entry'; entryId: string }
  | { ok: true; kind: 'batch'; target: PriorDraftTarget }
  | {
      ok: false;
      reason: 'malformed' | 'missing_draft' | 'library_mismatch' | 'missing_entry';
      raw: string;
      missingDraftId?: string;
      actualLibrarySlug?: string;
      expectedLibrarySlug?: string;
    };

export function makeDraftRefToken(draftId: string): string {
  return `${DRAFT_REF_PREFIX}${draftId}`;
}

export function parseBatchRefToken(token: string): ParsedBatchRef | null {
  const trimmed = token.trim();
  if (trimmed.startsWith(DRAFT_REF_PREFIX)) {
    const id = trimmed.slice(DRAFT_REF_PREFIX.length).trim();
    if (!id) return { kind: 'malformed', raw: trimmed };
    return { kind: 'draft', draftId: id, raw: trimmed };
  }
  if (trimmed.startsWith(PREV_REF_PREFIX)) {
    const rawIdx = trimmed.slice(PREV_REF_PREFIX.length).trim();
    if (!/^\d+$/.test(rawIdx)) {
      return { kind: 'malformed', raw: trimmed };
    }
    const index = Number(rawIdx);
    if (!Number.isSafeInteger(index)) {
      return { kind: 'malformed', raw: trimmed };
    }
    return { kind: 'prev', index, raw: trimmed };
  }
  return null;
}

export function isBatchRefToken(token: string): boolean {
  const trimmed = token.trim();
  return trimmed.startsWith(DRAFT_REF_PREFIX) || trimmed.startsWith(PREV_REF_PREFIX);
}

/**
 * 与入库校验（`normalizeRelationValueList`）共用同一套拆分与裁剪规则。
 */
export function extractRelationTokens(rawVal: unknown): string[] {
  return normalizeRelationValueList(rawVal);
}

/**
 * 清洗与入库共用的单条关联引用解析规则：
 * - 识别并拦截格式非法的 `@prev:x` / `@draft:` 引用；
 * - 校验同批草稿引用存在且位于当前草稿之前；
 * - 校验同批草稿与已有条目所属分类与字段 `targetLibrarySlug` 一致。
 */
export function resolveRelationToken(
  token: string,
  context: {
    priorDrafts: readonly PriorDraftTarget[];
    expectedLibrarySlug?: string;
    existingEntryLibraryById?: ReadonlyMap<string, string>;
  }
): RelationTokenResolution {
  const { priorDrafts, expectedLibrarySlug, existingEntryLibraryById } = context;
  const trimmed = token.trim();
  const parsed = parseBatchRefToken(trimmed);

  if (!parsed) {
    if (existingEntryLibraryById) {
      const actualSlug = existingEntryLibraryById.get(trimmed);
      if (!actualSlug) {
        return {
          ok: false,
          reason: 'missing_entry',
          raw: trimmed,
          expectedLibrarySlug,
        };
      }
      if (expectedLibrarySlug && actualSlug !== expectedLibrarySlug) {
        return {
          ok: false,
          reason: 'library_mismatch',
          raw: trimmed,
          actualLibrarySlug: actualSlug,
          expectedLibrarySlug,
        };
      }
    }
    return { ok: true, kind: 'entry', entryId: trimmed };
  }

  if (parsed.kind === 'malformed') {
    return {
      ok: false,
      reason: 'malformed',
      raw: trimmed,
      expectedLibrarySlug,
    };
  }

  const target =
    parsed.kind === 'draft'
      ? priorDrafts.find((p) => p.draftId === parsed.draftId)
      : priorDrafts[parsed.index];

  if (!target) {
    return {
      ok: false,
      reason: 'missing_draft',
      raw: trimmed,
      missingDraftId: parsed.kind === 'draft' ? parsed.draftId : undefined,
      expectedLibrarySlug,
    };
  }

  if (expectedLibrarySlug && target.librarySlug !== expectedLibrarySlug) {
    return {
      ok: false,
      reason: 'library_mismatch',
      raw: trimmed,
      actualLibrarySlug: target.librarySlug,
      expectedLibrarySlug,
    };
  }

  return { ok: true, kind: 'batch', target };
}

/**
 * 接收 AI 归类草稿后：
 * 1. 先按统一规则规范化关联值（去空白、拆分逗号分隔字符串）；
 * 2. 为每条草稿分配稳定 draftId，并将位置耦合的 `@prev:<idx>`（含带空白的 `" @prev:0"`）按原始下标转为 `@draft:<draftId>`。
 */
export function normalizeCaptureDrafts(
  rawDrafts: readonly CommitDraftEntryItem[],
  libMap?: ReadonlyMap<string, LibraryRecord>
): ManagedCaptureDraft[] {
  const assignedIds = rawDrafts.map((d) => d.draftId?.trim() || createId('dft'));

  return rawDrafts.map((draft, currentIdx) => {
    const lib = libMap?.get(draft.librarySlug);
    const fieldByKey = lib ? new Map(lib.fields.map((f) => [f.key, f])) : null;
    const nextData: Record<string, unknown> = { ...draft.data };

    const convertToken = (rawToken: string): string => {
      const token = rawToken.trim();
      const parsed = parseBatchRefToken(token);
      if (!parsed || parsed.kind !== 'prev') return token;
      if (parsed.index >= 0 && parsed.index < currentIdx && assignedIds[parsed.index]) {
        return makeDraftRefToken(assignedIds[parsed.index]);
      }
      return makeDraftRefToken(`missing_prev_${parsed.index}`);
    };

    for (const [k, v] of Object.entries(nextData)) {
      const fDef = fieldByKey?.get(k);
      if (fDef && fDef.type !== 'relation') {
        continue;
      }

      if (fDef?.type === 'relation') {
        const tokens = extractRelationTokens(v);
        nextData[k] = tokens.map(convertToken);
        continue;
      }

      // 未匹配到分类定义时，只要值里包含批次引用（如 " @prev:0"），也同样规范化转换
      const candidateTokens = extractRelationTokens(v);
      if (candidateTokens.some(isBatchRefToken)) {
        nextData[k] = candidateTokens.map(convertToken);
      }
    }

    return {
      ...draft,
      draftId: assignedIds[currentIdx],
      data: nextData,
    };
  });
}

/**
 * 收集草稿中全部非批次引用的已有记录 ID，供自动归类一次性批量校验存在性与所属分类。
 */
export function collectReferencedExistingEntryIds(
  drafts: readonly DraftEntryItem[],
  libMap: ReadonlyMap<string, LibraryRecord>
): string[] {
  const ids: string[] = [];
  for (const d of drafts) {
    const lib = libMap.get(d.librarySlug);
    if (!lib) continue;
    for (const [k, v] of Object.entries(d.data)) {
      const fDef = lib.fields.find((f) => f.key === k);
      if (fDef?.type !== 'relation') continue;
      for (const token of extractRelationTokens(v)) {
        if (token && !isBatchRefToken(token)) {
          ids.push(token);
        }
      }
    }
  }
  return ids;
}

/**
 * 入库前解析单条草稿中的关联引用（共用 `extractRelationTokens` + `resolveRelationToken`）。
 * 遇到非法格式、已删除草稿、跨分类引用或单选多值时直接抛出明确异常，由外层事务原子回滚。
 */
export function resolveDraftDataForCommit(
  draft: CommitDraftEntryItem,
  lib: LibraryRecord | null,
  priorTargets: readonly PriorDraftTarget[]
): Record<string, unknown> {
  const resolved: Record<string, unknown> = { ...draft.data };
  const fieldByKey = lib ? new Map(lib.fields.map((f) => [f.key, f])) : null;

  const resolveSingleToken = (
    token: string,
    fieldLabel: string,
    expectedLibrarySlug?: string
  ): string => {
    const res = resolveRelationToken(token, {
      priorDrafts: priorTargets,
      expectedLibrarySlug,
    });
    if (!res.ok) {
      if (res.reason === 'malformed') {
        throw new Error(`关联字段「${fieldLabel}」包含无效的草稿引用（${res.raw}），请重新选择后再保存`);
      }
      if (res.reason === 'library_mismatch') {
        throw new Error(
          `关联字段「${fieldLabel}」引用了不匹配的分类草稿（${res.actualLibrarySlug}），请重新选择后再保存`
        );
      }
      throw new Error(`关联字段「${fieldLabel}」指向的草稿已被删除或尚未创建，请重新选择关联后再保存`);
    }
    if (res.kind === 'batch') {
      if (!res.target.createdEntryId) {
        throw new Error(`关联字段「${fieldLabel}」指向的草稿尚未创建，请重新选择关联后再保存`);
      }
      return res.target.createdEntryId;
    }
    return res.entryId;
  };

  for (const [k, v] of Object.entries(resolved)) {
    const fDef = fieldByKey?.get(k);
    if (fDef && fDef.type !== 'relation') {
      continue;
    }
    const fieldLabel = fDef?.label ?? k;
    const expectedSlug = fDef?.relationConfig?.targetLibrarySlug;

    const tokens = extractRelationTokens(v);
    if (fDef?.type === 'relation') {
      const nextIds = Array.from(
        new Set(
          tokens
            .map((tok) =>
              isBatchRefToken(tok) ? resolveSingleToken(tok, fieldLabel, expectedSlug) : tok
            )
            .filter(Boolean)
        )
      );
      if (fDef.relationConfig?.allowMultiple === false && nextIds.length > 1) {
        throw new Error(`关联字段「${fieldLabel}」仅支持关联 1 条记录`);
      }
      resolved[k] = nextIds;
    } else if (tokens.some(isBatchRefToken)) {
      resolved[k] = Array.from(
        new Set(
          tokens
            .map((tok) =>
              isBatchRefToken(tok) ? resolveSingleToken(tok, fieldLabel, expectedSlug) : tok
            )
            .filter(Boolean)
        )
      );
    }
  }

  return resolved;
}
