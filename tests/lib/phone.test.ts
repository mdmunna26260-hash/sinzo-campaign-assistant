import { describe, expect, test } from 'vitest';
import { normalizePhone, parsePhoneList } from '@/lib/phone';
import { formatPhone, maskPhone } from '@/lib/phone-format';

const BD = { defaultCountry: 'BD' };
const e164 = (input: unknown) => {
  const result = normalizePhone(input, BD);
  return result.ok ? result.e164 : `✗ ${result.problem}`;
};

describe('normalizePhone', () => {
  test.each([
    ['01712345678', 'local form'],
    ['1712345678', 'Excel dropped the leading zero'],
    ['8801712345678', 'country code without plus'],
    ['+8801712345678', 'already E.164'],
    ['+880 1712-345678', 'spaces and dashes'],
    ['+88 01712 345678', '+88 written before the local form'],
    ['+880 01712345678', 'extra zero after the country code'],
    ['88001712345678', 'extra zero, no plus'],
    ['008801712345678', 'international prefix'],
    ['1712345678.0', 'number saved as a decimal'],
    ["'01712345678", "Excel's text marker"],
    ['০১৭১২৩৪৫৬৭৮', 'Bangla digits'],
    ['\u202a+8801712345678\u202c', 'invisible direction marks copied from a phone'],
    ['Phone: 01712345678', 'label in the cell'],
  ])('%s (%s)', (input) => {
    expect(e164(input)).toBe('+8801712345678');
  });

  test('accepts every mobile prefix from 013 to 019', () => {
    for (const prefix of ['013', '014', '015', '016', '017', '018', '019']) {
      expect(e164(`${prefix}12345678`)).toBe(`+88${prefix}12345678`);
    }
  });

  test.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['8.80171E+12', 'rounded'],
    ['8,80171E+12', 'rounded'],
    ['01712345678 / 01812345678', 'several'],
    ['01712-345678, 01812-345678', 'several'],
    ['01112345678', 'not_mobile'],
    ['01012345678', 'not_mobile'],
    ['01212345678', 'not_mobile'],
    ['0171234567', 'invalid'],
    ['017123456789', 'invalid'],
    ['17123456789', 'invalid'],
    ['Rahim', 'invalid'],
    ['12345', 'invalid'],
  ])('rejects %j as %s', (input, problem) => {
    expect(e164(input)).toBe(`✗ ${problem}`);
  });

  test('says how a local number is wrong', () => {
    expect(normalizePhone('0171234567', BD)).toMatchObject({ message: 'Too few digits: 01… numbers have 11' });
    expect(normalizePhone('017123456789', BD)).toMatchObject({ message: 'Too many digits: 01… numbers have 11' });
  });

  test('marks numbers from other countries', () => {
    expect(normalizePhone('+919876543210', BD)).toEqual({ ok: true, e164: '+919876543210', country: 'IN', foreign: true });
    expect(normalizePhone('919876543210', BD)).toMatchObject({ e164: '+919876543210', foreign: true });
  });

  test('uses the configured country for local numbers', () => {
    expect(normalizePhone('9876543210', { defaultCountry: 'IN' })).toMatchObject({ e164: '+919876543210', foreign: false });
    expect(normalizePhone('+8801712345678', { defaultCountry: 'IN' })).toMatchObject({ foreign: true });
  });
});

test('parsePhoneList reads pasted numbers and reports the ones it cannot use', () => {
  expect(parsePhoneList('01712345678\n+880 1812-345678, 01712345678;abc\n\n123', BD)).toEqual({
    valid: ['+8801712345678', '+8801812345678'],
    invalid: ['abc', '123'],
  });
});

test('display helpers', () => {
  expect(formatPhone('+8801712345678')).toBe('+880 1712-345678');
  expect(formatPhone('+919876543210')).toBe('+919876543210');
  expect(maskPhone('+8801712345678')).toBe('+88017•••678');
});

test('demo numbers are only accepted while demo data is on', () => {
  expect(normalizePhone('01101234567', { defaultCountry: 'BD' })).toMatchObject({ ok: false, problem: 'not_mobile' });
  expect(normalizePhone('01101234567', { defaultCountry: 'BD', demoData: true })).toMatchObject({ ok: true, e164: '+8801101234567' });
  expect(normalizePhone('01012345678', { defaultCountry: 'BD', demoData: true })).toMatchObject({ ok: false });
});
