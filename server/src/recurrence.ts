import {
  addDays,
  addMonthsClamped,
  addYearsClamped,
  formatYMD,
  parseYMD,
  weekStartMonday,
  weekdayMondayIndex,
} from './time.js';

export type RecurrenceFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
export type WeekdayCode = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';

export type ParsedRecurrenceRule = {
  freq: RecurrenceFrequency;
  interval: number;
  byday: WeekdayCode[];
};

const FREQUENCIES: RecurrenceFrequency[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
const WEEKDAYS: WeekdayCode[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const WEEKDAY_INDEX: Record<WeekdayCode, number> = {
  MO: 0,
  TU: 1,
  WE: 2,
  TH: 3,
  FR: 4,
  SA: 5,
  SU: 6,
};
const MS_PER_DAY = 86_400_000;

export class RecurrenceError extends Error {}

export function parseRecurrenceRule(rule: string): ParsedRecurrenceRule {
  const tokens = rule
    .trim()
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
  if (tokens.length === 0) throw new RecurrenceError('重复规则不能为空');

  let freq: RecurrenceFrequency | undefined;
  let interval = 1;
  let byday: WeekdayCode[] | undefined;

  for (const token of tokens) {
    const eq = token.indexOf('=');
    if (eq <= 0) throw new RecurrenceError(`重复规则片段无效：${token}`);
    const key = token.slice(0, eq).trim().toUpperCase();
    const value = token.slice(eq + 1).trim().toUpperCase();
    if (key === 'FREQ') {
      if (!FREQUENCIES.includes(value as RecurrenceFrequency)) {
        throw new RecurrenceError(`不支持的重复频率：${value}`);
      }
      freq = value as RecurrenceFrequency;
    } else if (key === 'INTERVAL') {
      if (!/^\d+$/.test(value)) throw new RecurrenceError('INTERVAL 必须是正整数');
      const parsed = Number(value);
      if (parsed < 1 || parsed > 999) throw new RecurrenceError('INTERVAL 超出范围（1-999）');
      interval = parsed;
    } else if (key === 'BYDAY') {
      const parts = value.split(',').map((part) => part.trim());
      if (parts.length === 0 || parts.some((part) => !WEEKDAYS.includes(part as WeekdayCode))) {
        throw new RecurrenceError('BYDAY 仅支持 MO,TU,WE,TH,FR,SA,SU');
      }
      const unique = Array.from(new Set(parts)) as WeekdayCode[];
      byday = unique.sort((a, b) => WEEKDAY_INDEX[a] - WEEKDAY_INDEX[b]);
    } else {
      throw new RecurrenceError(`不支持的重复规则字段：${key}`);
    }
  }

  if (!freq) throw new RecurrenceError('重复规则缺少 FREQ');
  if (byday && freq !== 'WEEKLY') {
    throw new RecurrenceError('BYDAY 仅支持 WEEKLY');
  }
  return { freq, interval, byday: byday ?? [] };
}

export function validateRecurrenceRule(rule: string): void {
  parseRecurrenceRule(rule);
}

/**
 * 计算下一次重复日期。
 * - baseDate：当前实例日期；anchorDate：系列首实例日期，用于月/年重复保持原始日号。
 * - 月末夹取：1/31 月付 -> 2/28 或 2/29；下一年从原始日号继续，不永久漂移。
 */
export function nextOccurrence(
  ruleText: string,
  baseDate: string,
  anchorDate: string = baseDate,
): string {
  const rule = parseRecurrenceRule(ruleText);
  parseYMD(baseDate);
  const anchor = parseYMD(anchorDate);

  switch (rule.freq) {
    case 'DAILY':
      return addDays(baseDate, rule.interval);
    case 'WEEKLY': {
      if (rule.byday.length === 0) {
        return addDays(baseDate, rule.interval * 7);
      }
      const base = parseYMD(baseDate);
      const baseMs = Date.UTC(base.year, base.month - 1, base.day);
      const baseWeekday = weekdayMondayIndex(baseDate);
      const weekStart = weekStartMonday(baseDate);
      const currentOffsets = rule.byday
        .map((day) => WEEKDAY_INDEX[day])
        .filter((offset) => offset > baseWeekday)
        .sort((a, b) => a - b);
      if (currentOffsets.length > 0) {
        return addDays(weekStart, currentOffsets[0] as number);
      }
      const nextWeekStart = addDays(weekStart, rule.interval * 7);
      const nextOffset = Math.min(...rule.byday.map((day) => WEEKDAY_INDEX[day]));
      // 保证结果严格晚于 baseDate（跨周时一定成立）；baseMs 仅用于说明。
      void baseMs;
      return addDays(nextWeekStart, nextOffset);
    }
    case 'MONTHLY':
      return addMonthsClamped(baseDate, rule.interval, anchor.day);
    case 'YEARLY':
      return addYearsClamped(baseDate, rule.interval, anchor.day);
  }
}

export function occurrenceKeyFor(baseDate: string): string {
  return formatYMD(parseYMD(baseDate));
}

export function dayOffsetFrom(baseDate: string, targetDate: string): number {
  const a = parseYMD(baseDate);
  const b = parseYMD(targetDate);
  const aMs = Date.UTC(a.year, a.month - 1, a.day);
  const bMs = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((bMs - aMs) / MS_PER_DAY);
}
