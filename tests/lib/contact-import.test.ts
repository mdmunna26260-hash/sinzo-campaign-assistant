import { describe, expect, test } from 'vitest';
import { CONTACT_FIELDS, guessMapping, OPT_OUT_FIELDS } from '@/lib/columns';
import { countPlan, planContactImport, planOptOutImport, type ContactImportOptions, type ExistingContact } from '@/lib/contact-import';

const TODAY = '2026-12-22';
const options: ContactImportOptions = {
  defaultCountry: 'BD', includeForeign: false, existing: 'fill', addTags: [], savedInPhone: false, consent: null, today: TODAY,
};

const rahim: ExistingContact = {
  id: 'c1', phone: '+8801712345678', name: 'Rahim', tags: ['vip'], segmentLabel: null, consentStatus: 'UNKNOWN',
  consentSource: null, consentDate: null, notes: null, lastPurchaseOn: '2026-10-01', inPhone: false,
};

function plan(headers: string[], rows: string[][], extra: Partial<ContactImportOptions> = {}, existing: ExistingContact[] = [], suppressed: string[] = []) {
  return planContactImport(rows, guessMapping(headers, CONTACT_FIELDS), { ...options, ...extra }, new Map(existing.map((c) => [c.phone, c])), new Set(suppressed));
}

describe('who gets imported', () => {
  test('new, repeated, unreadable and foreign numbers', () => {
    const result = plan(['Name', 'Phone'], [
      ['Rahim', '01712345678'], ['Rahim again', '+880 1712-345678'], ['Karim', '0181234567'], ['Priya', '+919876543210'], ['Empty', ''],
    ]);
    expect(result.map((row) => [row.row, row.outcome, row.notes])).toEqual([
      [2, 'create', []],
      [3, 'duplicate', ['Same number as row 2']],
      [4, 'invalid', ['Too few digits: 01… numbers have 11']],
      [5, 'foreign', ['Number from another country']],
      [6, 'invalid', ['No phone number']],
    ]);
    expect(countPlan(result)).toMatchObject({ create: 1, duplicate: 1, invalid: 2, foreign: 1, consentMissing: 1, agreed: 0 });
  });

  test('foreign numbers come in only when asked for', () => {
    expect(plan(['Phone'], [['+919876543210']], { includeForeign: true })[0]).toMatchObject({ outcome: 'create', phone: '+919876543210' });
  });

  test('a number in the name column is not used as a name', () => {
    expect(plan(['Name', 'Phone'], [['01712345678', '01712345678']])[0]!.values.name).toBeNull();
  });
});

describe('customers already here', () => {
  const row = [['Rahim Uddin', '01712345678', 'dhaka', '2026-11-20', 'Likes denim']];
  const headers = ['Name', 'Phone', 'Tags', 'Last purchase', 'Notes'];

  test('fill keeps what is known and adds what is missing', () => {
    expect(plan(headers, row, {}, [rahim])[0]).toMatchObject({
      outcome: 'update', contactId: 'c1',
      values: { name: 'Rahim', tags: ['vip', 'dhaka'], notes: 'Likes denim', lastPurchaseOn: '2026-11-20' },
    });
  });

  test('overwrite prefers the file, but never blanks a value', () => {
    expect(plan(headers, [['Rahim Uddin', '01712345678', '', '', '']], { existing: 'overwrite' }, [rahim])[0]).toMatchObject({
      outcome: 'update', values: { name: 'Rahim Uddin', tags: ['vip'], lastPurchaseOn: '2026-10-01' },
    });
  });

  test('skip leaves details alone', () => {
    expect(plan(headers, row, { existing: 'skip' }, [rahim])[0]).toMatchObject({ outcome: 'unchanged', values: { name: 'Rahim', tags: ['vip'] } });
  });

  test('an older purchase date never replaces a newer one', () => {
    expect(plan(['Phone', 'Last purchase'], [['01712345678', '2025-01-01']], { existing: 'overwrite' }, [rahim])[0]).toMatchObject({ outcome: 'unchanged' });
  });

  test('an export of the phone book marks people as saved', () => {
    expect(plan(['Phone'], [['01712345678']], { savedInPhone: true, existing: 'skip' }, [rahim])[0]).toMatchObject({ outcome: 'update', values: { inPhone: true } });
  });
});

describe('consent', () => {
  const everyone = { source: 'Website form', date: '2026-06-01', evidence: 'Form responses sheet' };

  test('importing a number is not consent, and neither is an old order', () => {
    const [row] = plan(['Name', 'Phone', 'Last purchase'], [['Rahim', '01712345678', '2026-11-01']]);
    expect(row).toMatchObject({ consent: 'unknown', newConsent: null });
  });

  test('a yes in the file needs both a source and a date', () => {
    const headers = ['Phone', 'Consent', 'Consent source', 'Consent date'];
    const result = plan(headers, [
      ['01712345671', 'Yes', 'Checkout checkbox', '01/06/2026'],
      ['01712345672', 'Yes', '', '01/06/2026'],
      ['01712345673', 'Yes', 'Checkout checkbox', ''],
      ['01712345674', 'Yes', 'Checkout checkbox', '01/06/2030'],
      ['01712345675', 'Yes', 'Checkout checkbox', 'last summer'],
      ['01712345676', 'No', 'Checkout checkbox', '01/06/2026'],
    ]);
    expect(result.map((row) => row.consent)).toEqual(['agreed', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown']);
    expect(result[0]!.newConsent).toEqual({ source: 'Checkout checkbox', date: '2026-06-01', evidence: 'Import, row 2' });
    expect(result.map((row) => row.notes[0])).toEqual([
      undefined,
      'Says yes, but not where they agreed. Consent not recorded',
      'Says yes, but not when they agreed. Consent not recorded',
      'The date they agreed is in the future. Consent not recorded',
      'Could not read the date "last summer". Consent not recorded',
      undefined,
    ]);
  });

  test('a statement for the whole file covers rows without their own answer', () => {
    const result = plan(['Phone', 'Consent'], [['01712345671', ''], ['01712345672', 'no'], ['01712345673', 'yes']], { consent: everyone });
    expect(result.map((row) => row.consent)).toEqual(['agreed', 'unknown', 'agreed']);
    expect(result[0]!.newConsent).toEqual(everyone);
  });

  test('someone on the opt-out list stays opted out, whatever the file says', () => {
    const [row] = plan(['Phone', 'Consent', 'Consent source', 'Consent date'], [['01712345678', 'yes', 'Website form', '2026-12-01']], { consent: everyone }, [], ['+8801712345678']);
    expect(row).toMatchObject({ outcome: 'create', consent: 'opted_out', newConsent: null, newOptOut: false });
  });

  test('one opt-out row beats every yes for the same number', () => {
    const result = plan(['Phone', 'Consent'], [['01712345678', 'yes'], ['01712345678', 'STOP']], { consent: everyone });
    expect(result[0]).toMatchObject({ outcome: 'create', consent: 'opted_out', newConsent: null, newOptOut: true });
    expect(result[1]).toMatchObject({ outcome: 'duplicate' });
  });

  test('an existing yes is kept, and only a newer one is added to the history', () => {
    const agreed: ExistingContact = { ...rahim, consentStatus: 'OPTED_IN', consentSource: 'WhatsApp message', consentDate: '2026-06-01' };
    const headers = ['Phone', 'Consent', 'Consent source', 'Consent date'];
    expect(plan(['Phone'], [['01712345678']], {}, [agreed])[0]).toMatchObject({ outcome: 'unchanged', consent: 'agreed', newConsent: null });
    expect(plan(headers, [['01712345678', 'yes', 'Form', '2026-01-01']], {}, [agreed])[0]).toMatchObject({ newConsent: null });
    expect(plan(headers, [['01712345678', 'yes', 'Form', '2026-09-01']], {}, [agreed])[0]).toMatchObject({ newConsent: { source: 'Form', date: '2026-09-01' } });
  });
});

test('opt-out files opt out every readable number', () => {
  const headers = ['Number', 'Message', 'Date'];
  const result = planOptOutImport(
    [['01712345678', 'STOP please', '20/12/2026'], ['01712345678', 'stop', ''], ['01812345678', 'not interested', ''], ['01912345678', '', ''], ['bad', 'stop', '']],
    guessMapping(headers, OPT_OUT_FIELDS),
    { defaultCountry: 'BD', today: TODAY, keywords: ['stop'] },
    new Set(['+8801912345678']),
  );
  expect(result.map((row) => [row.outcome, row.keyword, row.date])).toEqual([
    ['add', 'stop', '2026-12-20'],
    ['duplicate', 'stop', TODAY],
    ['add', null, TODAY],
    ['already', null, TODAY],
    ['invalid', 'stop', TODAY],
  ]);
});

test('an orders export: Date becomes the last purchase, Address becomes notes', () => {
  const result = plan(['Name', 'Phone', 'Date', 'Address'], [
    ['Rahim', '01712345678', '2026-12-20T09:28:46.587Z', 'Yksg2, civil gate'],
  ]);
  expect(result[0]).toMatchObject({
    outcome: 'create',
    values: { lastPurchaseOn: '2026-12-20', notes: 'Yksg2, civil gate' },
  });
  expect(result[0]!.consent).toBe('unknown');
});
