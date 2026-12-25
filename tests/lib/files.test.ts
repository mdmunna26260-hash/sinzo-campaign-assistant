import { describe, expect, test } from 'vitest';
import { intoLists } from '@/lib/broadcast';
import { CONTACT_FIELDS, guessMapping, PRODUCT_FIELDS } from '@/lib/columns';
import { readConsent, soundsLikeNoConsent } from '@/lib/consent';
import { toCsv, unguardCell } from '@/lib/csv';
import { can } from '@/lib/permissions';
import { mergeTags, parseTags } from '@/lib/text';
import { toVCards } from '@/lib/vcard';

describe('guessMapping', () => {
  test('a plain customer list', () => {
    expect(guessMapping(['Customer Name', 'Mobile', 'Tags', 'Last Order Date'], CONTACT_FIELDS)).toMatchObject({
      name: 0, phone: 1, tags: 2, lastPurchaseOn: 3, consentStatus: null,
    });
  });

  test('Google Forms responses, where the timestamp is the consent date', () => {
    expect(guessMapping(['Timestamp', 'Your name', 'WhatsApp number'], CONTACT_FIELDS)).toMatchObject({ consentDate: 0, name: 1, phone: 2 });
  });

  test('a Google Contacts export', () => {
    expect(guessMapping(['First Name', 'Last Name', 'Labels', 'Phone 1 - Label', 'Phone 1 - Value'], CONTACT_FIELDS)).toMatchObject({
      name: 0, lastName: 1, tags: 2, phone: 4,
    });
  });

  test('Bangla headers', () => {
    expect(guessMapping(['নাম', 'মোবাইল নম্বর'], CONTACT_FIELDS)).toMatchObject({ name: 0, phone: 1 });
  });

  test('camelCase product headers, with the discounted price as the price', () => {
    expect(guessMapping(['productName', 'price', 'salePrice', 'stockQuantity', 'imageUrl', 'slug'], PRODUCT_FIELDS)).toMatchObject({
      name: 0, compareAtPrice: 1, price: 2, stockQty: 3, imageUrl: 4, productUrl: 5,
    });
  });

  test('one price column is the price', () => {
    expect(guessMapping(['title', 'price', 'sku'], PRODUCT_FIELDS)).toMatchObject({ name: 0, price: 1, sku: 2, compareAtPrice: null });
  });
});

describe('consent words', () => {
  test('only a clear yes counts', () => {
    expect(['Yes', 'opted-in', 'TRUE', 'হ্যাঁ'].map(readConsent)).toEqual(['agreed', 'agreed', 'agreed', 'agreed']);
    expect(['STOP', 'Unsubscribed', 'opt-out'].map(readConsent)).toEqual(['opted_out', 'opted_out', 'opted_out']);
    expect(['', 'no', 'maybe', 'customer', 'pending'].map(readConsent)).toEqual(Array(5).fill('unknown'));
  });

  test('a past order is not a yes', () => {
    expect(['Old customers', 'Past orders', 'phone book', 'imported'].map(soundsLikeNoConsent)).toEqual([true, true, true, true]);
    expect(['Website form', 'Asked by WhatsApp message', 'Checkout checkbox on order', 'Eid stall sign-up'].map(soundsLikeNoConsent)).toEqual([false, false, false, false]);
  });
});

describe('CSV', () => {
  test('quotes, Bangla and Excel compatibility', () => {
    expect(toCsv([['Name', 'Note'], ['রহিম', 'said "yes", twice']])).toBe('\ufeffName,Note\r\nরহিম,"said ""yes"", twice"\r\n');
  });

  test('text from customers cannot run as a formula, phone numbers stay intact', () => {
    expect(toCsv([['=HYPERLINK("http://x")', '@name', '+8801712345678']])).toBe('\ufeff"\'=HYPERLINK(""http://x"")",\'@name,+8801712345678\r\n');
    expect(unguardCell("'=1+1")).toBe('=1+1');
    expect(unguardCell("'quoted'")).toBe("'quoted'");
  });
});

describe('vCard', () => {
  test('one card per person, readable by Android and iPhone', () => {
    expect(toVCards([{ name: 'Rahim, Uddin', phone: '+8801712345678', tags: ['vip'] }], 'Sinzo')).toBe(
      ['BEGIN:VCARD', 'VERSION:3.0', 'N:;Rahim\\, Uddin;;;', 'FN:Rahim\\, Uddin', 'TEL;TYPE=CELL:+8801712345678', 'CATEGORIES:Sinzo,vip', 'END:VCARD', ''].join('\r\n'),
    );
  });

  test('unnamed customers get a findable name', () => {
    expect(toVCards([{ name: null, phone: '+8801712345678' }], 'Sinzo')).toContain('FN:Customer 5678');
  });

  test('long Bangla names are folded at 75 bytes without breaking a character', () => {
    const name = 'মোহাম্মদ আব্দুর রহমান চৌধুরী বীর উত্তম';
    const card = toVCards([{ name, phone: '+8801712345678' }], 'Sinzo');
    for (const line of card.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(card.replaceAll('\r\n ', '')).toContain(`FN:${name}`);
  });
});

describe('broadcast lists', () => {
  const people = Array.from({ length: 600 }, (_, index) => index);

  test('splits into lists of 256', () => {
    const lists = intoLists(people, 256, 'Winter drop');
    expect(lists.map((list) => list.people.length)).toEqual([256, 256, 88]);
    expect(lists.map((list) => list.name)).toEqual(['Winter drop 1', 'Winter drop 2', 'Winter drop 3']);
    expect(lists.flatMap((list) => list.people)).toEqual(people);
  });

  test('a single list keeps the plain name, no people means no lists', () => {
    expect(intoLists(people.slice(0, 256), 256, 'Eid').map((list) => list.name)).toEqual(['Eid']);
    expect(intoLists([], 256, 'Eid')).toEqual([]);
    expect(() => intoLists(people, 0, 'Eid')).toThrow(RangeError);
  });
});

test('tags are split, trimmed and compared without case', () => {
  expect(parseTags('vip, Dhaka; VIP ||new::: * myContacts')).toEqual(['vip', 'Dhaka', 'new', 'myContacts']);
  expect(mergeTags(['VIP'], ['vip', 'new'])).toEqual(['VIP', 'new']);
});

describe('roles', () => {
  test('staff can work campaigns but not delete people or change consent', () => {
    expect(can('STAFF', 'tasks.update')).toBe(true);
    expect(can('STAFF', 'conversations.log')).toBe(true);
    expect(can('STAFF', 'optouts.add')).toBe(true);
    expect(can('STAFF', 'contacts.delete')).toBe(false);
    expect(can('STAFF', 'consent.record')).toBe(false);
    expect(can('STAFF', 'contacts.export')).toBe(false);
    expect(can('STAFF', 'optouts.lift')).toBe(false);
  });

  test('only admins lift opt-outs, manage people and change settings', () => {
    for (const permission of ['optouts.lift', 'users.manage', 'settings.manage'] as const) {
      expect(can('MANAGER', permission)).toBe(false);
      expect(can('ADMIN', permission)).toBe(true);
    }
  });
});
