import { z } from 'zod';
import { count } from './text';

const tagList = z.array(z.string().trim().min(1).max(40)).max(30).default([]);
const dayCount = z.coerce.number().int().min(1).max(3650);

export const segmentRulesSchema = z.object({
  tagsAny: tagList,
  tagsAll: tagList,
  tagsNone: tagList,
  labels: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  /** What the segment lists. Only people who agreed are ever messaged or exported. */
  consent: z.enum(['agreed', 'unknown', 'opted_out', 'any']).default('agreed'),
  purchase: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('any') }),
      z.object({ kind: z.literal('within'), days: dayCount }),
      z.object({ kind: z.literal('not_within'), days: dayCount }),
      z.object({ kind: z.literal('no_date') }),
    ])
    .default({ kind: 'any' }),
  inPhone: z.enum(['any', 'yes', 'no']).default('any'),
  savedOurNumber: z.enum(['any', 'yes', 'no', 'unknown']).default('any'),
  addedWithinDays: dayCount.nullable().default(null),
  /** Leaves out people who were sent a campaign in the last N days. */
  quietDays: dayCount.nullable().default(null),
});

export type SegmentRules = z.infer<typeof segmentRulesSchema>;

export const EMPTY_RULES: SegmentRules = segmentRulesSchema.parse({});

const either = (values: readonly string[], word: string) =>
  values.length < 2 ? (values[0] ?? '') : `${values.slice(0, -1).join(', ')} ${word} ${values.at(-1)}`;

/** The rules in words, for lists and exports. */
export function describeRules(rules: SegmentRules): string[] {
  const parts: string[] = [];
  if (rules.labels.length) parts.push(`Customer type ${either(rules.labels, 'or')}`);
  if (rules.tagsAny.length) parts.push(`Tagged ${either(rules.tagsAny, 'or')}`);
  if (rules.tagsAll.length) parts.push(`Tagged ${either(rules.tagsAll, 'and')}`);
  if (rules.tagsNone.length) parts.push(`Not tagged ${either(rules.tagsNone, 'or')}`);
  if (rules.purchase.kind === 'within') parts.push(`Bought in the last ${count(rules.purchase.days, 'day')}`);
  if (rules.purchase.kind === 'not_within') parts.push(`Last bought more than ${count(rules.purchase.days, 'day')} ago`);
  if (rules.purchase.kind === 'no_date') parts.push('No purchase date');
  if (rules.inPhone === 'yes') parts.push('Saved in your phone');
  if (rules.inPhone === 'no') parts.push('Not saved in your phone');
  if (rules.savedOurNumber === 'yes') parts.push('Saved your number');
  if (rules.savedOurNumber === 'no') parts.push('Have not saved your number');
  if (rules.savedOurNumber === 'unknown') parts.push('Not known if they saved your number');
  if (rules.addedWithinDays) parts.push(`Added in the last ${count(rules.addedWithinDays, 'day')}`);
  if (rules.quietDays) parts.push(`No campaign in the last ${count(rules.quietDays, 'day')}`);
  if (rules.consent === 'unknown') parts.push('Consent not recorded');
  if (rules.consent === 'opted_out') parts.push('Opted out');
  if (rules.consent === 'any') parts.push('Any consent status');
  return parts.length ? parts : ['Everyone who agreed'];
}
