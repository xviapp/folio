import type { LibraryRecord } from '@/db/models';
import { formatLocalDate } from './date';

const PREFERRED_OCCURRED_DATE_KEYS_BY_SLUG: Record<string, string[]> = {
  diary: ['diary_date'],
  daily_bills: ['spent_at'],
  my_assets: ['buy_date'],
  reading_logs: ['read_date'],
  health_logs: ['log_date'],
  media_vault: ['finished_date'],
};

const NON_OCCURRED_DATE_KEY_RE = /(?:expir|due|deadline)/i;

function normalizeDateString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function asCleanText(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  return String(raw).trim();
}

function asFiniteNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function formatCompactNumber(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function truncateSnippet(raw: string, maxLen = 72): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen)}…` : collapsed;
}

function extractPrimaryTitle(lib: LibraryRecord, data: Record<string, unknown>): string {
  const titleKey = lib.views.card.titleFieldKey || lib.fields[0]?.key || '';
  let candidate = titleKey ? asCleanText(data[titleKey]) : '';
  if (!candidate) {
    const fallback = lib.fields.find(
      (f) =>
        (f.type === 'text' || f.type === 'select') &&
        asCleanText(data[f.key]).length > 0
    );
    if (fallback) {
      candidate = asCleanText(data[fallback.key]);
    }
  }
  if (!candidate) return '';
  const firstLine =
    candidate
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean) ?? '';
  return firstLine.length > 48 ? `${firstLine.slice(0, 48)}…` : firstLine;
}

/**
 * 提取条目所属的“发生日期”（YYYY-MM-DD）：
 * 优先按专题常用日期字段、日历日期字段或非到期类 date 字段提取，缺省回退至 fallbackTs 本地日期。
 */
export function extractEntryOccurredDate(
  lib: LibraryRecord,
  data: Record<string, unknown>,
  fallbackTs: number = Date.now()
): string {
  const preferredKeys = PREFERRED_OCCURRED_DATE_KEYS_BY_SLUG[lib.slug] ?? [];
  for (const key of preferredKeys) {
    const valid = normalizeDateString(data[key]);
    if (valid) return valid;
  }

  const calendarKey = lib.views.calendar?.dateFieldKey;
  if (calendarKey && !NON_OCCURRED_DATE_KEY_RE.test(calendarKey)) {
    const valid = normalizeDateString(data[calendarKey]);
    if (valid) return valid;
  }

  const sortKey = lib.views.card.sortFieldKey;
  if (sortKey && !NON_OCCURRED_DATE_KEY_RE.test(sortKey)) {
    const sortField = lib.fields.find((f) => f.key === sortKey);
    if (sortField?.type === 'date') {
      const valid = normalizeDateString(data[sortKey]);
      if (valid) return valid;
    }
  }

  for (const field of lib.fields) {
    if (field.type !== 'date') continue;
    if (NON_OCCURRED_DATE_KEY_RE.test(field.key)) continue;
    const valid = normalizeDateString(data[field.key]);
    if (valid) return valid;
  }

  return formatLocalDate(fallbackTs);
}

/**
 * 提取条目中所有 image 类型字段存储的图片路径/URI（有序去重），供专题同步时间线携带配图。
 */
export function extractEntryImages(
  lib: LibraryRecord,
  data: Record<string, unknown>
): string[] {
  const images: string[] = [];
  const seen = new Set<string>();
  for (const field of lib.fields) {
    if (field.type !== 'image') continue;
    const raw = data[field.key];
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        images.push(trimmed);
      }
    } else if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === 'string') {
          const trimmed = item.trim();
          if (trimmed && !seen.has(trimmed)) {
            seen.add(trimmed);
            images.push(trimmed);
          }
        }
      }
    }
  }
  return images;
}

/**
 * 纯本地离线生成自然中文时间线动态文案，供“专题新增 -> 自动同步日常时间线”使用。
 */
export function buildLocalTimelineNarrative(
  lib: LibraryRecord,
  data: Record<string, unknown>,
  linkedTitlesByField?: Record<string, string[]>,
  fallbackTs?: number
): { narrative: string; occurredDate: string } {
  const occurredDate = extractEntryOccurredDate(lib, data, fallbackTs);

  if (lib.slug === 'diary') {
    const rawContent = typeof data.content === 'string' ? data.content : '';
    if (rawContent.trim()) {
      return { narrative: rawContent, occurredDate };
    }
    const mood = asCleanText(data.mood);
    const weather = asCleanText(data.weather);
    const hints = [mood ? `心情${mood}` : '', weather ? `天气${weather}` : ''].filter(Boolean);
    return {
      narrative: hints.length > 0 ? `记了一篇日记（${hints.join(' · ')}）` : '记了一篇日记',
      occurredDate,
    };
  }

  if (lib.slug === 'daily_bills') {
    const title = asCleanText(data.title);
    const amount = asFiniteNumber(data.amount);
    const category = asCleanText(data.category);
    const note = asCleanText(data.note);
    const linkedAsset = linkedTitlesByField?.related_asset?.[0]?.trim() ?? '';

    let head = '';
    if (amount !== null && title) {
      head = `消费 ¥${formatCompactNumber(amount)} · ${title}`;
    } else if (amount !== null) {
      head = `消费 ¥${formatCompactNumber(amount)}`;
    } else if (title) {
      head = `记录消费 · ${title}`;
    } else {
      head = '记录了一笔消费';
    }
    if (category) {
      head += `（${category}）`;
    }
    if (linkedAsset) {
      head += `，关联「${linkedAsset}」`;
    }
    if (note && note !== title) {
      head += `：${truncateSnippet(note, 60)}`;
    }
    return { narrative: head, occurredDate };
  }

  if (lib.slug === 'my_assets') {
    const itemName = asCleanText(data.item_name) || '新物品';
    const buyPrice = asFiniteNumber(data.buy_price);
    const resaleValue = asFiniteNumber(data.resale_value);
    const status = asCleanText(data.status);

    if (status === '想买') {
      const priceHint =
        buyPrice !== null && buyPrice > 0 ? `（预计 ¥${formatCompactNumber(buyPrice)}）` : '';
      return { narrative: `将「${itemName}」加入心愿单${priceHint}`, occurredDate };
    }
    if (status === '已出闲置') {
      const resaleHint =
        resaleValue !== null && resaleValue > 0
          ? `（回血 ¥${formatCompactNumber(resaleValue)}）`
          : '';
      return { narrative: `已出闲置「${itemName}」${resaleHint}`, occurredDate };
    }
    const priceHint =
      buyPrice !== null && buyPrice > 0 ? `（¥${formatCompactNumber(buyPrice)}）` : '';
    return { narrative: `入手了「${itemName}」${priceHint}`, occurredDate };
  }

  if (lib.slug === 'books') {
    const bookTitle = asCleanText(data.book_title) || '未命名书籍';
    const author = asCleanText(data.author);
    const status = asCleanText(data.status);
    if (status === '已读完') {
      const authorHint = author ? `（${author}）` : '';
      return { narrative: `读完了《${bookTitle}》${authorHint}`, occurredDate };
    }
    if (status === '想读') {
      return { narrative: `将《${bookTitle}》加入了想读书单`, occurredDate };
    }
    return { narrative: `将《${bookTitle}》加入了阅读书架`, occurredDate };
  }

  if (lib.slug === 'reading_logs') {
    const bookTitle = linkedTitlesByField?.book?.[0]?.trim() ?? '';
    const duration = asFiniteNumber(data.duration_min);
    const endPage = asFiniteNumber(data.end_page);
    const note = asCleanText(data.note);
    const snippet = truncateSnippet(note, 72);

    const hasDuration = duration !== null && duration > 0;
    const hasEndPage = endPage !== null && endPage > 0;

    let head = '';
    if (bookTitle) {
      if (hasDuration && hasEndPage) {
        head = `阅读《${bookTitle}》${formatCompactNumber(duration)} 分钟，读至第 ${formatCompactNumber(endPage)} 页`;
      } else if (hasDuration) {
        head = `阅读《${bookTitle}》${formatCompactNumber(duration)} 分钟`;
      } else if (hasEndPage) {
        head = `阅读《${bookTitle}》至第 ${formatCompactNumber(endPage)} 页`;
      }
    } else {
      const metricParts: string[] = [];
      if (hasDuration) metricParts.push(`${formatCompactNumber(duration)} 分钟`);
      if (hasEndPage) metricParts.push(`读至第 ${formatCompactNumber(endPage)} 页`);
      if (metricParts.length > 0) {
        head = `阅读 ${metricParts.join('，')}`;
      }
    }

    if (head && snippet) {
      return { narrative: `${head}：${snippet}`, occurredDate };
    }
    if (head) {
      return { narrative: head, occurredDate };
    }
    if (snippet) {
      return {
        narrative: bookTitle ? `读《${bookTitle}》笔记：${snippet}` : `阅读笔记：${snippet}`,
        occurredDate,
      };
    }
    return {
      narrative: bookTitle ? `记录了《${bookTitle}》的阅读打卡` : '完成了一次阅读打卡',
      occurredDate,
    };
  }

  if (lib.slug === 'media_vault') {
    const workTitle = asCleanText(data.work_title) || '未命名作品';
    const mediaType = asCleanText(data.media_type);
    const rating = asFiniteNumber(data.rating);
    const review = truncateSnippet(asCleanText(data.review_note), 64);
    const typeLabel = mediaType || '作品';
    const ratingHint = rating !== null && rating > 0 ? `（${formatCompactNumber(rating)}★）` : '';
    const reviewHint = review ? `：${review}` : '';
    return {
      narrative: `记录了${typeLabel}《${workTitle}》${ratingHint}${reviewHint}`,
      occurredDate,
    };
  }

  // 通用专题 / 用户自定义分类智能离线文案
  const title = extractPrimaryTitle(lib, data);
  const titleKey = lib.views.card.titleFieldKey || lib.fields[0]?.key || '';
  const extras: string[] = [];

  for (const field of lib.fields) {
    if (extras.length >= 2) break;
    if (field.key === titleKey) continue;
    if (
      field.type === 'image' ||
      field.type === 'date' ||
      field.type === 'rollup' ||
      field.type === 'formula'
    ) {
      continue;
    }

    if (field.type === 'relation') {
      const linked = linkedTitlesByField?.[field.key]?.filter(Boolean) ?? [];
      if (linked.length > 0) {
        extras.push(linked.slice(0, 2).join('、'));
      }
      continue;
    }

    const raw = data[field.key];
    if (field.type === 'currency') {
      const n = asFiniteNumber(raw);
      if (n !== null) extras.push(`¥${formatCompactNumber(n)}`);
    } else if (field.type === 'number') {
      const n = asFiniteNumber(raw);
      if (n !== null) {
        extras.push(field.unit ? `${formatCompactNumber(n)}${field.unit}` : formatCompactNumber(n));
      }
    } else if (field.type === 'rating') {
      const n = asFiniteNumber(raw);
      if (n !== null && n > 0) extras.push(`${formatCompactNumber(n)}★`);
    } else if (field.type === 'select') {
      const text = asCleanText(raw);
      if (text) extras.push(text);
    }
  }

  if (title) {
    const detail = extras.length > 0 ? `（${extras.join(' · ')}）` : '';
    return {
      narrative: `在「${lib.name}」记录了「${title}」${detail}`,
      occurredDate,
    };
  }

  return {
    narrative: `在「${lib.name}」新增了一条记录`,
    occurredDate,
  };
}

/**
 * 为时间线关联条目胶囊生成紧凑实时摘要（如 "¥58" / "40分钟 · P148" / "开心"）
 */
export function buildEntryKeySummary(
  lib: LibraryRecord,
  data: Record<string, unknown>
): string {
  if (lib.slug === 'diary') {
    const mood = asCleanText(data.mood);
    const weather = asCleanText(data.weather);
    if (mood) return mood;
    if (weather) return weather;
    const tags = Array.isArray(data.tags) ? data.tags.map(asCleanText).filter(Boolean) : [];
    return tags[0] ?? '';
  }

  if (lib.slug === 'daily_bills') {
    const amount = asFiniteNumber(data.amount);
    if (amount !== null) return `¥${formatCompactNumber(amount)}`;
    return asCleanText(data.category);
  }

  if (lib.slug === 'my_assets') {
    const price = asFiniteNumber(data.buy_price);
    const status = asCleanText(data.status);
    if (price !== null && price > 0) {
      if (status === '想买' || status === '已出闲置') {
        return `¥${formatCompactNumber(price)} · ${status}`;
      }
      return `¥${formatCompactNumber(price)}`;
    }
    return status;
  }

  if (lib.slug === 'reading_logs') {
    const duration = asFiniteNumber(data.duration_min);
    const endPage = asFiniteNumber(data.end_page);
    const parts: string[] = [];
    if (duration !== null && duration > 0) parts.push(`${formatCompactNumber(duration)}分钟`);
    if (endPage !== null && endPage > 0) parts.push(`P${formatCompactNumber(endPage)}`);
    if (parts.length > 0) return parts.join(' · ');
    return asCleanText(data.log_type);
  }

  if (lib.slug === 'books') {
    const status = asCleanText(data.status);
    const rating = asFiniteNumber(data.rating);
    const parts = [status, rating !== null && rating > 0 ? `${formatCompactNumber(rating)}★` : ''].filter(
      Boolean
    );
    return parts.join(' · ') || asCleanText(data.author);
  }

  if (lib.slug === 'media_vault') {
    const mediaType = asCleanText(data.media_type);
    const rating = asFiniteNumber(data.rating);
    return [mediaType, rating !== null && rating > 0 ? `${formatCompactNumber(rating)}★` : '']
      .filter(Boolean)
      .join(' · ');
  }

  if (lib.slug === 'med_cabinet') {
    const stock = asFiniteNumber(data.stock_count);
    if (stock !== null) return `余 ${formatCompactNumber(stock)}`;
    return asCleanText(data.purpose);
  }

  if (lib.slug === 'health_logs') {
    const score = asFiniteNumber(data.feeling_score);
    if (score !== null && score > 0) return `${formatCompactNumber(score)}★`;
    const dose = asFiniteNumber(data.dose_units);
    if (dose !== null && dose > 0) return `${formatCompactNumber(dose)} 剂`;
    return '';
  }

  // 通用自定义库兜底：优先取卡片指标或右侧胶囊字段
  const fieldByKey = new Map(lib.fields.map((f) => [f.key, f]));
  const candidateKeys = [
    ...(lib.views.card.footerMetricKeys ?? []),
    ...(lib.views.card.rightBadgeFieldKey ? [lib.views.card.rightBadgeFieldKey] : []),
  ];

  const parts: string[] = [];
  const seen = new Set<string>();
  for (const key of candidateKeys) {
    if (parts.length >= 2) break;
    if (seen.has(key)) continue;
    seen.add(key);
    const field = fieldByKey.get(key);
    if (!field) continue;
    const raw = data[key];
    if (field.type === 'currency') {
      const n = asFiniteNumber(raw);
      if (n !== null) parts.push(`¥${formatCompactNumber(n)}`);
    } else if (field.type === 'number') {
      const n = asFiniteNumber(raw);
      if (n !== null) {
        parts.push(field.unit ? `${formatCompactNumber(n)}${field.unit}` : formatCompactNumber(n));
      }
    } else if (field.type === 'rating') {
      const n = asFiniteNumber(raw);
      if (n !== null && n > 0) parts.push(`${formatCompactNumber(n)}★`);
    } else if (field.type === 'select') {
      const text = asCleanText(raw);
      if (text) parts.push(text);
    }
  }
  return parts.join(' · ');
}
