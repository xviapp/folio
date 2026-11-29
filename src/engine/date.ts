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
