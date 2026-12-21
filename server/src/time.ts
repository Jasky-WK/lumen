export type YMD = { year: number; month: number; day: number };

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export function parseYMD(date: string): YMD {
  const match = DATE_RE.exec(date);
  if (!match) throw new Error(`日期格式无效：${date}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`日期不存在：${date}`);
  }
  return { year, month, day };
}

export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    parseYMD(value);
    return true;
  } catch {
    return false;
  }
}

export function formatYMD(ymd: YMD): string {
  const y = String(ymd.year).padStart(4, '0');
  const m = String(ymd.month).padStart(2, '0');
  const d = String(ymd.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayInTimeZone(timeZone = 'Asia/Shanghai', now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '01';
  return formatYMD({ year: Number(get('year')), month: Number(get('month')), day: Number(get('day')) });
}

export function addDays(date: string, days: number): string {
  const { year, month, day } = parseYMD(date);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return formatYMD({
    year: next.getUTCFullYear(),
    month: next.getUTCMonth() + 1,
    day: next.getUTCDate(),
  });
}

export function diffDays(from: string, to: string): number {
  const a = parseYMD(from);
  const b = parseYMD(to);
  const aMs = Date.UTC(a.year, a.month - 1, a.day);
  const bMs = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((bMs - aMs) / MS_PER_DAY);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addMonthsClamped(date: string, months: number, anchorDay?: number): string {
  const base = parseYMD(date);
  const monthIndex = base.month - 1 + months;
  const year = base.year + Math.floor(monthIndex / 12);
  const month = ((monthIndex % 12) + 12) % 12 + 1;
  const day = Math.min(anchorDay ?? base.day, daysInMonth(year, month));
  return formatYMD({ year, month, day });
}

export function addYearsClamped(date: string, years: number, anchorDay?: number): string {
  const base = parseYMD(date);
  const year = base.year + years;
  const month = base.month;
  const day = Math.min(anchorDay ?? base.day, daysInMonth(year, month));
  return formatYMD({ year, month, day });
}

export function weekdayMondayIndex(date: string): number {
  const { year, month, day } = parseYMD(date);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return (weekday + 6) % 7;
}

export function weekStartMonday(date: string): string {
  return addDays(date, -weekdayMondayIndex(date));
}

export function localDayBounds(date: string): { start: string; end: string } {
  return { start: `${date}T00:00:00.000Z`, end: `${date}T23:59:59.999Z` };
}

/** 返回指定时刻在目标时区相对 UTC 的偏移毫秒数（东八区为 +8h）。 */
function timeZoneOffsetMs(timeZone: string, instantMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instantMs));
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const value = parts.find((part) => part.type === type)?.value ?? '0';
    return Number(value);
  };
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

/** 将指定时区的本地日期 + HH:MM 转换为 UTC 毫秒时间戳。 */
export function zonedDateTimeToUtcMs(timeZone: string, date: string, time: string): number {
  const { year, month, day } = parseYMD(date);
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) throw new Error(`时间格式无效：${time}`);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new Error(`时间格式无效：${time}`);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offset = timeZoneOffsetMs(timeZone, utcGuess);
  let timestamp = utcGuess - offset;
  const refined = timeZoneOffsetMs(timeZone, timestamp);
  if (refined !== offset) timestamp = utcGuess - refined;
  return timestamp;
}
