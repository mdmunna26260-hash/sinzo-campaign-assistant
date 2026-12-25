import { DateTime } from 'luxon';
import { toAsciiDigits } from './text';

/** Calendar days travel as "YYYY-MM-DD" and are stored as UTC midnight. */
export type Day = string;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function isDay(value: unknown): value is Day {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && DateTime.fromISO(value).isValid;
}

export const dayToDate = (day: Day): Date => new Date(`${day}T00:00:00.000Z`);
export const dateToDay = (date: Date): Day => date.toISOString().slice(0, 10);

export function today(timezone: string, now = new Date()): Day {
  return DateTime.fromJSDate(now).setZone(timezone).toISODate()!;
}

export function addDays(day: Day, days: number): Day {
  return DateTime.fromISO(day, { zone: 'utc' }).plus({ days }).toISODate()!;
}

export function daysBetween(from: Day, to: Day): number {
  return Math.round((dayToDate(to).getTime() - dayToDate(from).getTime()) / 86_400_000);
}

/** The moment a calendar day starts in the given timezone. */
export function startOfDay(day: Day, timezone: string): Date {
  return DateTime.fromISO(day, { zone: timezone }).toJSDate();
}

export function formatDay(value: Day | Date | null | undefined): string {
  if (!value) return '';
  const day = typeof value === 'string' ? value : dateToDay(value);
  return DateTime.fromISO(day, { zone: 'utc', locale: 'en-GB' }).toFormat('d LLL yyyy');
}

export function formatMoment(value: Date | null | undefined, timezone: string): string {
  if (!value) return '';
  return DateTime.fromJSDate(value).setZone(timezone).setLocale('en-GB').toFormat("d LLL yyyy, h:mm a");
}

/** "today", "tomorrow", "3 days ago", "in 5 days" */
export function relativeDay(day: Day, from: Day): string {
  const diff = daysBetween(from, day);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff === -1) return 'yesterday';
  return diff > 0 ? `in ${diff} days` : `${-diff} days ago`;
}

export type DayOrder = 'day-first' | 'month-first';

/**
 * 05/12/2026 is ambiguous on its own. Look at the whole column: a second part
 * above 12 proves month-first. Otherwise assume day-first, as in Bangladesh.
 */
export function detectDayOrder(values: readonly string[]): DayOrder {
  let monthFirst = false;
  for (const value of values) {
    const match = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}/.exec(toAsciiDigits(value.trim()));
    if (!match) continue;
    if (Number(match[1]) > 12) return 'day-first';
    if (Number(match[2]) > 12) monthFirst = true;
  }
  return monthFirst ? 'month-first' : 'day-first';
}

/** Reads the date formats seen in spreadsheets. Returns null when unsure. */
export function parseDay(input: string, order: DayOrder = 'day-first'): Day | null {
  const text = toAsciiDigits(input).trim();
  if (text === '') return null;

  let year: number, month: number, day: number;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(text);
  const numeric = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:[,\s].*)?$/.exec(text);
  const dayName = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?,?[\s-]+(\d{4}|\d{2})(?:[,\s].*)?$/i.exec(text);
  const nameDay = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:[,\s].*)?$/i.exec(text);

  if (iso) {
    [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (numeric) {
    const [a, b] = [Number(numeric[1]), Number(numeric[2])];
    [day, month] = order === 'day-first' ? [a, b] : [b, a];
    year = Number(numeric[3]);
  } else if (dayName ?? nameDay) {
    const [dayText, monthText, yearText] = dayName
      ? [dayName[1], dayName[2], dayName[3]]
      : [nameDay![2], nameDay![1], nameDay![3]];
    day = Number(dayText);
    month = MONTHS.indexOf(monthText!.slice(0, 3).toLowerCase()) + 1;
    year = Number(yearText);
  } else {
    return null;
  }

  if (year < 100) year += 2000;
  const parsed = DateTime.fromObject({ year, month: month || 13, day });
  return parsed.isValid && year >= 2000 && year < 2100 ? parsed.toISODate() : null;
}
