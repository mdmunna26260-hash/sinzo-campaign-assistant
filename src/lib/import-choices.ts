import { z } from 'zod';
import { CONTACT_FIELDS, guessMapping, OPT_OUT_FIELDS, PRODUCT_FIELDS, type FieldSpec, type Mapping } from './columns';
import { NOT_A_YES, soundsLikeNoConsent } from './consent';
import { isDay } from './dates';

const column = z.coerce.number().int().min(0).max(200).nullable();
const mappingOf = <K extends string>(fields: readonly { key: K }[]) =>
  z.object(Object.fromEntries(fields.map((field) => [field.key, column.default(null)])) as Record<K, z.ZodDefault<typeof column>>);

const day = z.string().refine(isDay, 'Pick a date');

export const contactChoicesSchema = z.object({
  mapping: mappingOf(CONTACT_FIELDS),
  includeForeign: z.boolean().default(false),
  existing: z.enum(['fill', 'overwrite', 'skip']).default('fill'),
  addTags: z.array(z.string().max(40)).max(20).default([]),
  savedInPhone: z.boolean().default(false),
  consent: z
    .object({
      source: z.string().trim().min(3, 'Say where they agreed').max(120).refine((source) => !soundsLikeNoConsent(source), NOT_A_YES),
      date: day,
      evidence: z.string().trim().max(300).nullable().default(null),
    })
    .nullable()
    .default(null),
});

export const optOutChoicesSchema = z.object({ mapping: mappingOf(OPT_OUT_FIELDS) });

export const productChoicesSchema = z.object({
  mapping: mappingOf(PRODUCT_FIELDS),
  fullList: z.boolean().default(false),
});

export type ContactChoices = z.infer<typeof contactChoicesSchema>;
export type OptOutChoices = z.infer<typeof optOutChoicesSchema>;
export type ProductChoices = z.infer<typeof productChoicesSchema>;

const guess = <K extends string>(headers: readonly string[], fields: readonly (FieldSpec & { key: K })[]): Mapping<K> =>
  guessMapping(headers, fields);

export const firstContactChoices = (headers: readonly string[]) =>
  contactChoicesSchema.parse({ mapping: guess(headers, CONTACT_FIELDS) });
export const firstOptOutChoices = (headers: readonly string[]) =>
  optOutChoicesSchema.parse({ mapping: guess(headers, OPT_OUT_FIELDS) });
export const firstProductChoices = (headers: readonly string[]) =>
  productChoicesSchema.parse({ mapping: guess(headers, PRODUCT_FIELDS) });
