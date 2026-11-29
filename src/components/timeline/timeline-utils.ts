import type { TimelinePostRecord } from '@/db/models';
import { formatLocalDate, formatLocalDateOffset } from '@/engine/date';

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface TimelineDayGroup {
  date: string;
  heading: string;
  posts: TimelinePostRecord[];
}

export interface TimelineHeaderDateInfo {
  title: string;
  dateMeta: string;
  shortLabel: string;
  isToday: boolean;
}

/**
 * 格式化首页标题栏日期文案：
 * - 今天：title = "今天"，dateMeta = "MM月DD日 周X"
 * - 昨天：title = "昨天"，dateMeta = "MM月DD日 周X"
 * - 今年其他天：title = "MM月DD日"，dateMeta = "周X"
 * - 跨年：title = "MM月DD日"，dateMeta = "YYYY年 周X"
 */
export function formatTimelineHeaderDate(
  dateStr: string,
  now: Date = new Date()
): TimelineHeaderDateInfo {
  const trimmed = dateStr.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) {
    return {
      title: '日常',
      dateMeta: trimmed || '未知日期',
      shortLabel: trimmed || '日常',
      isToday: false,
    };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const mm = match[2];
  const dd = match[3];
  const localDate = new Date(year, month - 1, day);
  const weekday = WEEKDAY_LABELS[localDate.getDay()] ?? '';
  const todayStr = formatLocalDate(now);
  const yesterdayStr = formatLocalDateOffset(-1, now);

  if (trimmed === todayStr) {
    return {
      title: '今天',
      dateMeta: `${mm}月${dd}日 周${weekday}`,
      shortLabel: '今天',
      isToday: true,
    };
  }

  if (trimmed === yesterdayStr) {
    return {
      title: '昨天',
      dateMeta: `${mm}月${dd}日 周${weekday}`,
      shortLabel: '昨天',
      isToday: false,
    };
  }

  const sameYear = year === now.getFullYear();
  return {
    title: `${mm}月${dd}日`,
    dateMeta: sameYear ? `周${weekday}` : `${year}年 周${weekday}`,
    shortLabel: sameYear ? `${mm}月${dd}日` : `${year}/${mm}/${dd}`,
    isToday: false,
  };
}

/**
 * 将 YYYY-MM-DD 格式化为友好日期分组标题：
 * - 今天：今天 · MM月DD日
 * - 昨天：昨天 · MM月DD日
 * - 其它：YYYY年MM月DD日 周X
 */
export function formatTimelineDayHeading(dateStr: string, now: Date = new Date()): string {
  const trimmed = dateStr.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) {
    return trimmed || '未知日期';
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const mm = match[2];
  const dd = match[3];

  const todayStr = formatLocalDate(now);
  if (trimmed === todayStr) {
    return `今天 · ${mm}月${dd}日`;
  }

  const yesterdayStr = formatLocalDateOffset(-1, now);
  if (trimmed === yesterdayStr) {
    return `昨天 · ${mm}月${dd}日`;
  }

  const localDate = new Date(year, month - 1, day);
  const weekday = WEEKDAY_LABELS[localDate.getDay()] ?? '';
  return `${year}年${mm}月${dd}日 周${weekday}`;
}

/**
 * 将毫秒时间戳格式化为本地 HH:mm
 */
export function formatLocalTimeHHmm(timestampMs: number): string {
  const d = new Date(timestampMs);
  if (Number.isNaN(d.getTime())) {
    return '--:--';
  }
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * 按 occurredDate 聚合时间线动态，保持原有倒序排列
 */
export function groupTimelinePostsByDate(
  posts: readonly TimelinePostRecord[],
  now: Date = new Date()
): TimelineDayGroup[] {
  const groups: TimelineDayGroup[] = [];
  const groupByDate = new Map<string, TimelineDayGroup>();

  for (const post of posts) {
    const key = post.occurredDate || formatLocalDate(post.occurredAt);
    let group = groupByDate.get(key);
    if (!group) {
      group = {
        date: key,
        heading: formatTimelineDayHeading(key, now),
        posts: [],
      };
      groupByDate.set(key, group);
      groups.push(group);
    }
    group.posts.push(post);
  }

  return groups;
}

/**
 * 判断一条动态是否存在与当前正文不同的原始输入
 */
export function hasDistinctRawInput(post: TimelinePostRecord): boolean {
  const raw = post.rawInput.trim();
  const narrative = post.narrative.trim();
  return Boolean(raw && narrative && raw !== narrative);
}

/**
 * 提取单行预览文案（用于弹窗摘要与大图说明）
 */
export function getTimelinePostPreview(post: TimelinePostRecord, maxLen = 42): string {
  const source = post.narrative.trim() || post.rawInput.trim();
  const firstLine = source.split(/\r?\n/).find((line) => line.trim())?.trim() ?? '';
  if (!firstLine) {
    return post.images.length > 0 ? '图片记录' : '日常记录';
  }
  return firstLine.length > maxLen ? `${firstLine.slice(0, maxLen)}…` : firstLine;
}
