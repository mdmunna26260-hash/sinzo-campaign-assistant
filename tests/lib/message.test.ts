import { describe, expect, test } from 'vitest';
import { countCharacters, renderMessage, type MessageProduct } from '@/lib/message';
import { checkMessage, type CheckInput } from '@/lib/message-checks';
import { findOptOutKeyword } from '@/lib/opt-out-keywords';

const denim: MessageProduct = { name: 'Faded Black', price: '1400.00', currency: 'BDT', link: 'https://sinzooffcial.com/products/faded-black', availability: 'IN_STOCK' };
const jacket: MessageProduct = { ...denim, name: 'Box Jacket', price: '1650.00', link: 'https://sinzooffcial.com/products/box-jacket' };

describe('renderMessage', () => {
  test('fills in every variable', () => {
    const { text, missing } = renderMessage('Hi {name}, {product_name} is {price}: {product_link}', {
      name: 'রহিম', nameFallback: 'there', products: [denim],
    });
    expect(text).toBe('Hi রহিম, Faded Black is ৳1,400: https://sinzooffcial.com/products/faded-black');
    expect(missing).toEqual([]);
  });

  test('numbered variables pick the second and later products', () => {
    const { text } = renderMessage('{product_name} {price}, {product_name_2} {price_2}', { name: null, nameFallback: 'there', products: [denim, jacket] });
    expect(text).toBe('Faded Black ৳1,400, Box Jacket ৳1,650');
  });

  test('uses the fallback for customers without a name', () => {
    expect(renderMessage('Hi { Name }!', { name: null, nameFallback: 'there', products: [] }).text).toBe('Hi there!');
  });

  test('leaves what it cannot fill visible and reports it', () => {
    const { text, missing } = renderMessage('{price} {colour}', { name: 'A', nameFallback: 'there', products: [] });
    expect(text).toBe('{price} {colour}');
    expect(missing).toEqual(['{price}', '{colour}']);
  });

  test('a name with special characters is inserted as is', () => {
    expect(renderMessage('Hi {name}', { name: '$& {price}', nameFallback: 'there', products: [denim] }).text).toBe('Hi $& {price}');
  });
});

test('countCharacters counts what people see', () => {
  expect(countCharacters('abc')).toBe(3);
  expect(countCharacters('👨‍👩‍👧')).toBe(1);
  expect(countCharacters('কি')).toBe(1);
});

describe('checkMessage', () => {
  const ids = (input: Partial<CheckInput>) =>
    checkMessage({
      body: 'Hi {name}, {product_name} is {price}. Reply STOP to stop these messages.',
      mode: 'ONE_BY_ONE', products: [denim], staleAfterDays: 3, optOutKeywords: ['stop'], listSize: 256,
      ...input,
    }).map((check) => `${check.level}:${check.id}`);

  test('a good message passes', () => {
    expect(ids({ audience: { eligible: 40, messagedRecently: 0 } })).toEqual([]);
  });

  test('blocks what would go out broken', () => {
    expect(ids({ body: '' })).toEqual(['error:empty']);
    expect(ids({ body: 'Hi {nmae}. Reply STOP to stop.' })).toContain('error:unknown-{nmae}');
    expect(ids({ products: [] })).toEqual(expect.arrayContaining(['error:no-product-{price}', 'error:no-product-{product_name}']));
    expect(ids({ products: [{ ...denim, price: null }] })).toContain('error:no-price-{price}');
    expect(ids({ body: 'Hi {name} {product_link} STOP', products: [{ ...denim, link: null }] })).toContain('error:no-link-{product_link}');
    expect(ids({ audience: { eligible: 0, messagedRecently: 0 } })).toContain('error:nobody');
  });

  test('a broadcast cannot use {name}', () => {
    expect(ids({ mode: 'BROADCAST' })).toEqual(['error:broadcast-name']);
    expect(ids({ mode: 'BROADCAST', body: '{product_name} is {price}. Reply STOP to stop.' })).toEqual([]);
  });

  test('warns about stock and old product data', () => {
    expect(ids({ products: [{ ...denim, availability: 'OUT_OF_STOCK' }] })).toEqual(['warning:sold-out-Faded Black']);
    expect(ids({ products: [{ ...denim, availability: 'PREORDER' }] })).toEqual(['warning:preorder-Faded Black']);
    expect(ids({ products: [{ ...denim, daysSinceUpdate: 5 }] })).toEqual(['warning:stale-Faded Black']);
    expect(ids({ products: [{ ...denim, isActive: false }] })).toEqual(['warning:gone-Faded Black']);
  });

  test('warns about what makes people report a message', () => {
    expect(ids({ body: 'New drop!' })).toEqual(['warning:no-opt-out', 'warning:no-name']);
    expect(ids({ body: 'Hi {name} BIGGEST SALE EVER TODAY!!!! https://bit.ly/x STOP' })).toEqual(
      expect.arrayContaining(['warning:caps', 'warning:exclamation', 'warning:shortener']),
    );
    expect(ids({ audience: { eligible: 300, messagedRecently: 12 } })).toEqual(['warning:bulk', 'warning:recent']);
  });
});

describe('findOptOutKeyword', () => {
  const keywords = ['stop', 'unsubscribe', 'opt out', 'বন্ধ করুন'];
  test.each([
    ['STOP', 'stop'],
    ['Please stop!', 'stop'],
    ['Unsubscribe me', 'unsubscribe'],
    ['I want to opt-out', 'opt out'],
    ['মেসেজ বন্ধ করুন।', 'বন্ধ করুন'],
  ])('%s', (text, keyword) => {
    expect(findOptOutKeyword(text, keywords)).toBe(keyword);
  });

  test.each(['nonstop colours?', 'stopped by the shop', '', null])('%j has none', (text) => {
    expect(findOptOutKeyword(text, keywords)).toBeNull();
  });
});
