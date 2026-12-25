'use server';

import { describeRules, segmentRulesSchema } from '@/lib/segment-rules';
import type { ActionResult } from '@/lib/action-result';
import { countSegment, deleteSegment, saveSegment, type SegmentCounts } from '@/server/segments';
import { UserError } from '@/server/errors';
import { oneOf, text } from '@/server/form';
import { perform } from '@/server/guard';

const CONSENTS = ['agreed', 'unknown', 'opted_out', 'any'] as const;
const PURCHASE = ['any', 'within', 'not_within', 'no_date'] as const;
const PHONES = ['any', 'yes', 'no'] as const;
const SAVED = ['any', 'yes', 'no', 'unknown'] as const;

const day = (value: string): number | null => {
  const n = Number(value);
  return value !== '' && Number.isInteger(n) && n >= 1 && n <= 3650 ? n : null;
};
const list = (data: FormData, name: string) =>
  text(data, name).split(/[,;\n]/).map((part) => part.trim()).filter(Boolean).slice(0, 100);

function readSegmentForm(data: FormData) {
  const kind = oneOf(text(data, 'purchaseKind'), PURCHASE, 'any')!;
  const days = day(text(data, 'purchaseDays'));
  if ((kind === 'within' || kind === 'not_within') && days === null) {
    throw new UserError('Pick how many days, such as 90.', { purchaseDays: 'Enter a number of days, such as 90' });
  }
  return {
    name: text(data, 'name'),
    description: text(data, 'description'),
    rules: {
      tagsAny: list(data, 'tagsAny'),
      tagsAll: list(data, 'tagsAll'),
      tagsNone: list(data, 'tagsNone'),
      labels: list(data, 'labels'),
      consent: oneOf(text(data, 'consent'), CONSENTS, 'agreed'),
      purchase: kind === 'any' ? { kind } : kind === 'no_date' ? { kind } : { kind, days: days! },
      inPhone: oneOf(text(data, 'inPhone'), PHONES, 'any'),
      savedOurNumber: oneOf(text(data, 'savedOurNumber'), SAVED, 'any'),
      addedWithinDays: day(text(data, 'addedWithinDays')),
      quietDays: day(text(data, 'quietDays')),
    },
  };
}

export async function saveSegmentForm(id: string | null, data: FormData): Promise<ActionResult> {
  return perform('segments.manage', async (user) => {
    const input = readSegmentForm(data);
    await saveSegment(user, id, input);
    return { href: '/segments', message: id ? 'Segment saved' : 'Segment added' };
  });
}

export async function removeSegment(id: string): Promise<ActionResult> {
  return perform('segments.manage', async (user) => {
    await deleteSegment(user, String(id));
    return { message: 'Segment deleted' };
  });
}

/** The live count while the rules are being written. */
export async function previewSegment(rules: unknown): Promise<ActionResult<{ counts: SegmentCounts; words: string[] }>> {
  return perform('segments.manage', async () => {
    const parsed = segmentRulesSchema.parse(rules);
    return { data: { counts: await countSegment(parsed), words: describeRules(parsed) } };
  });
}
