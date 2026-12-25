import { describe, expect, test } from 'vitest';
import { addDays, detectDayOrder, formatDay, parseDay, relativeDay, today } from '@/lib/dates';
import { formatPrice, parsePrice } from '@/lib/money';

describe('parseDay', () => {
  test.each([
    ['2026-12-05', '2026-12-05'],
    ['2026-12-05T18:30:00Z', '2026-12-05'],
    ['05/12/2026', '2026-12-05'],
    ['5-12-26', '2026-12-05'],
    ['5.12.2026 14:05', '2026-12-05'],
    ['5 Dec 2026', '2026-12-05'],
    ['5th December, 2026', '2026-12-05'],
    ['05-Dec-26', '2026-12-05'],
    ['Dec 5, 2026', '2026-12-05'],
    ['০৫/১২/২০২৬', '2026-12-05'],
  ])('%s', (input, expected) => {
    expect(parseDay(input)).toBe(expected);
  });

  test.each(['', 'soon', '31/02/2026', '2026-13-01', '12/25/2026', '1712345678', '05/12/1890'])('%j is not a date', (input) => {
    expect(parseDay(input)).toBeNull();
  });

  test('the whole column decides whether days or months come first', () => {
    expect(detectDayOrder(['05/12/2026', '03/04/2026'])).toBe('day-first');
    expect(detectDayOrder(['05/12/2026', '12/25/2026'])).toBe('month-first');
    expect(detectDayOrder(['12/25/2026', '25/12/2026'])).toBe('day-first');
    expect(parseDay('12/05/2026', 'month-first')).toBe('2026-12-05');
  });
});

test('today follows the business timezone, not the server clock', () => {
  const lateEvening = new Date('2026-12-22T19:00:00Z');
  expect(today('UTC', lateEvening)).toBe('2026-12-22');
  expect(today('Asia/Dhaka', lateEvening)).toBe('2026-12-23');
});

test('day arithmetic and wording', () => {
  expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  expect(formatDay('2026-12-05')).toBe('5 Dec 2026');
  expect(relativeDay('2026-12-20', '2026-12-22')).toBe('2 days ago');
  expect(relativeDay('2026-12-23', '2026-12-22')).toBe('tomorrow');
});

describe('prices', () => {
  test.each([
    ['1400', '1400.00'],
    ['৳1,400', '1400.00'],
    ['BDT 1400.50', '1400.50'],
    ['Tk. 1,400', '1400.00'],
    ['1400/-', '1400.00'],
    ['1,40,000', '140000.00'],
    ['৳১,৪০০', '1400.00'],
  ])('reads %s', (input, expected) => {
    expect(parsePrice(input)).toBe(expected);
  });

  test.each(['', 'free', '-5', '1.400,50', '1400-1600'])('refuses to guess %j', (input) => {
    expect(parsePrice(input)).toBeNull();
  });

  test('writes prices the way sinzooffcial.com does', () => {
    expect(formatPrice('1400.00')).toBe('৳1,400');
    expect(formatPrice('1400.5')).toBe('৳1,400.50');
    expect(formatPrice('20', 'USD')).toBe('USD 20');
    expect(formatPrice(null)).toBe('');
  });
});
