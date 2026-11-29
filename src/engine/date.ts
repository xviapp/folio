/**
 * 返回本地时区的 YYYY-MM-DD 日期字符串，避免 UTC 偏移导致 0–8 点日期差一天
 */
export function formatLocalDate(input: Date | number = new Date()): string {
  const d = input instanceof Date ? input : new Date(input);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 返回相对于本地今天的偏移日期（offsetDays 可正可负）
 */
export function formatLocalDateOffset(offsetDays: number, base: Date = new Date()): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays);
  return formatLocalDate(d);
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 将 YYYY-MM-DD 按本地自然日偏移指定天数（正数向后，负数向前）
 */
export function shiftLocalDate(isoDate: string, deltaDays: number): string {
  const match = ISO_DATE_RE.exec(isoDate.trim());
  if (!match) {
    return formatLocalDateOffset(deltaDays);
  }
  const year = Number(match[1]);
  const monthIndex0 = Number(match[2]) - 1;
  const day = Number(match[3]);
  return formatLocalDate(new Date(year, monthIndex0, day + deltaDays));
}

/**
 * 为指定 YYYY-MM-DD 生成本地发生时间戳：
 * - 若为今天则返回当前时间；
 * - 若为其他日期则保留当前本地时分秒并落在目标日期，避免列表时间错乱。
 */
export function buildOccurredAtForDate(isoDate: string, now: Date = new Date()): number {
  const trimmed = isoDate.trim();
  if (!trimmed || trimmed === formatLocalDate(now)) {
    return now.getTime();
  }
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) {
    return now.getTime();
  }
  const year = Number(match[1]);
  const monthIndex0 = Number(match[2]) - 1;
  const day = Number(match[3]);
  return new Date(
    year,
    monthIndex0,
    day,
    now.getHours(),
    now.getMinutes(),
    now.getSeconds()
  ).getTime();
}

/**
 * 生成指定年月的月历日期格矩阵（前置空白格为 null，其余为 YYYY-MM-DD）
 * @param year 公历年份
 * @param monthIndex0 0-based 月份（0 = 1月，11 = 12月）
 */
export function buildMonthCalendarCells(year: number, monthIndex0: number): Array<string | null> {
  const firstWeekday = new Date(year, monthIndex0, 1).getDay();
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();
  const prefix = `${year}-${String(monthIndex0 + 1).padStart(2, '0')}`;
  const cells: Array<string | null> = [];
  for (let i = 0; i < firstWeekday; i++) {
    cells.push(null);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(`${prefix}-${String(d).padStart(2, '0')}`);
  }
  return cells;
}

/**
 * 格式化简短相对日期（今天 / 昨天 / N天前 / M/D）
 */
export function formatShortRelativeTime(ts: number, now: Date = new Date()): string {
  const d = new Date(ts);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86_400_000);
  if (diffDays <= 0) return '今天';
  if (diffDays === 1) return '昨天';
  if (diffDays < 7) return `${diffDays}天前`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

const HH_MM_RE = /^(\d{1,2}):(\d{2})$/;

/**
 * 规范化 HH:mm（24 小时制），不合法时返回 fallback
 */
export function normalizeTimeHHmm(raw: string, fallback = '21:00'): string {
  const match = HH_MM_RE.exec(String(raw ?? '').trim());
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallback;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * 返回本地时间的 HH:mm 字符串
 */
export function formatLocalHHmm(input: Date | number = new Date()): string {
  const d = input instanceof Date ? input : new Date(input);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * 返回指定 YYYY-MM-DD 的本地星期几（1 = 周一，7 = 周日）
 */
export function getIsoWeekday(isoDate: string): number {
  const match = ISO_DATE_RE.exec(isoDate.trim());
  const d = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date();
  const jsDay = d.getDay();
  return jsDay === 0 ? 7 : jsDay;
}

const WEEKDAY_CN = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export function formatWeekdayLabel(weekday1To7: number): string {
  return WEEKDAY_CN[weekday1To7] ?? '';
}

/**
 * 返回指定 YYYY-MM-DD 所在本地自然周（周一至周日）的周一日期字符串 YYYY-MM-DD
 */
export function getLocalWeekMonday(isoDate: string): string {
  const weekday = getIsoWeekday(isoDate);
  return shiftLocalDate(isoDate, -(weekday - 1));
}

/**
 * 将本地 YYYY-MM-DD 与 HH:mm 组合为毫秒时间戳（秒与毫秒为 0）
 */
export function buildLocalDateTimeTimestamp(isoDate: string, timeHHmm: string): number | null {
  const dateMatch = ISO_DATE_RE.exec(isoDate.trim());
  const timeMatch = HH_MM_RE.exec(timeHHmm.trim());
  if (!dateMatch || !timeMatch) return null;
  const h = Number(timeMatch[1]);
  const m = Number(timeMatch[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return new Date(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    h,
    m,
    0,
    0
  ).getTime();
}
