import { Prisma, type Segment } from '@/generated/prisma/client';
import { addDays, dateToDay, type Day } from '@/lib/dates';
import { segmentRulesSchema, type SegmentRules } from '@/lib/segment-rules';
import { clean } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { db, type Tx } from './db';
import { UserError } from './errors';
import { getToday } from './settings';

/**
 * The only definition of who may get a message. Every count, export and send
 * list uses it. The opt-out list is checked by number, not only by the status
 * on the contact, so the two can never disagree in someone's disfavour.
 */
export const CAN_BE_MESSAGED = Prisma.sql`(c."consentStatus" = 'OPTED_IN' AND NOT EXISTS (SELECT 1 FROM "Suppression" s WHERE s."phone" = c."phone"))`;

const lower = (values: readonly string[]) => values.map((value) => value.toLowerCase());
const hasAnyTag = (tags: readonly string[]) =>
  Prisma.sql`EXISTS (SELECT 1 FROM unnest(c."tags") AS t WHERE lower(t) = ANY(${lower(tags)}::text[]))`;

export function segmentWhere(rules: SegmentRules, now: Day): Prisma.Sql {
  const parts: Prisma.Sql[] = [Prisma.sql`TRUE`];
  const cutoff = (days: number) => Prisma.sql`${addDays(now, -days)}::date`;

  if (rules.tagsAny.length) parts.push(hasAnyTag(rules.tagsAny));
  for (const tag of rules.tagsAll) parts.push(hasAnyTag([tag]));
  if (rules.tagsNone.length) parts.push(Prisma.sql`NOT ${hasAnyTag(rules.tagsNone)}`);
  if (rules.labels.length) parts.push(Prisma.sql`lower(c."segmentLabel") = ANY(${lower(rules.labels)}::text[])`);

  if (rules.purchase.kind === 'within') parts.push(Prisma.sql`c."lastPurchaseOn" >= ${cutoff(rules.purchase.days)}`);
  if (rules.purchase.kind === 'not_within') parts.push(Prisma.sql`c."lastPurchaseOn" < ${cutoff(rules.purchase.days)}`);
  if (rules.purchase.kind === 'no_date') parts.push(Prisma.sql`c."lastPurchaseOn" IS NULL`);

  if (rules.inPhone !== 'any') parts.push(Prisma.sql`c."inPhone" = ${rules.inPhone === 'yes'}`);
  if (rules.savedOurNumber !== 'any') parts.push(Prisma.sql`c."savedOurNumber" = ${rules.savedOurNumber.toUpperCase()}::"SavedState"`);
  if (rules.addedWithinDays) parts.push(Prisma.sql`c."createdAt" >= ${cutoff(rules.addedWithinDays)}`);
  if (rules.quietDays) {
    parts.push(Prisma.sql`NOT EXISTS (SELECT 1 FROM "CampaignTask" t WHERE t."contactId" = c."id" AND t."sentAt" >= ${cutoff(rules.quietDays)})`);
  }
  if (rules.consent !== 'any') {
    const status = { agreed: 'OPTED_IN', unknown: 'UNKNOWN', opted_out: 'OPTED_OUT' }[rules.consent];
    parts.push(Prisma.sql`c."consentStatus" = ${status}::"ConsentStatus"`);
  }
  return Prisma.join(parts, ' AND ');
}

export type SegmentCounts = {
  matched: number;
  eligible: number;
  noConsent: number;
  optedOut: number;
  /** The rest counts only people who can be messaged. */
  inPhone: number;
  savedYes: number;
  savedNo: number;
  messagedRecently: number;
};

export async function countSegment(rules: SegmentRules, now?: Day, client: Tx = db): Promise<SegmentCounts> {
  const day = now ?? (await getToday(client));
  // Everyone matching the rules except the consent filter, so the page can say
  // how many people were left out and why.
  const where = segmentWhere({ ...rules, consent: rules.consent === 'agreed' ? 'any' : rules.consent }, day);
  const [row] = await client.$queryRaw<SegmentCounts[]>`
    SELECT
      count(*)::int AS "matched",
      count(*) FILTER (WHERE ok)::int AS "eligible",
      count(*) FILTER (WHERE "consentStatus" = 'UNKNOWN')::int AS "noConsent",
      count(*) FILTER (WHERE NOT ok AND "consentStatus" <> 'UNKNOWN')::int AS "optedOut",
      count(*) FILTER (WHERE ok AND "inPhone")::int AS "inPhone",
      count(*) FILTER (WHERE ok AND "savedOurNumber" = 'YES')::int AS "savedYes",
      count(*) FILTER (WHERE ok AND "savedOurNumber" = 'NO')::int AS "savedNo",
      count(*) FILTER (WHERE ok AND EXISTS (
        SELECT 1 FROM "CampaignTask" t WHERE t."contactId" = people."id" AND t."sentAt" >= ${addDays(day, -7)}::date
      ))::int AS "messagedRecently"
    FROM (SELECT c."id", c."consentStatus", c."inPhone", c."savedOurNumber", ${CAN_BE_MESSAGED} AS ok FROM "Contact" c WHERE ${where}) people`;
  return row!;
}

export type SegmentPerson = {
  id: string;
  name: string | null;
  phone: string;
  tags: string[];
  inPhone: boolean;
  savedOurNumber: 'UNKNOWN' | 'YES' | 'NO';
};

/** People in the segment who may be messaged, in a stable order. */
export async function listEligible(rules: SegmentRules, now: Day, client: Tx = db, limit?: number): Promise<SegmentPerson[]> {
  return client.$queryRaw<SegmentPerson[]>`
    SELECT c."id", c."name", c."phone", c."tags", c."inPhone", c."savedOurNumber"
    FROM "Contact" c
    WHERE ${segmentWhere(rules, now)} AND ${CAN_BE_MESSAGED}
    ORDER BY c."name" IS NULL, lower(c."name"), c."id"
    ${limit ? Prisma.sql`LIMIT ${limit}` : Prisma.empty}`;
}

export const readRules = (segment: Pick<Segment, 'rules'>): SegmentRules => segmentRulesSchema.parse(segment.rules);

export async function saveSegment(actor: Actor, id: string | null, input: { name: string; description: string; rules: unknown }): Promise<string> {
  const name = clean(input.name)?.slice(0, 80);
  if (!name) throw new UserError('Give the segment a name.', { name: 'Give the segment a name' });
  const data = { name, description: clean(input.description)?.slice(0, 300) ?? null, rules: segmentRulesSchema.parse(input.rules) };
  const taken = await db.segment.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, NOT: id ? { id } : undefined } });
  if (taken) throw new UserError(`You already have a segment called ${taken.name}.`, { name: 'This name is taken' });
  return db.$transaction(async (tx) => {
    const segment = id
      ? await tx.segment.update({ where: { id }, data })
      : await tx.segment.create({ data: { ...data, createdById: actor.id } });
    await audit(tx, actor, { action: id ? 'segment.update' : 'segment.create', entityType: 'segment', entityId: segment.id, summary: `${id ? 'Changed' : 'Created'} the segment ${name}` });
    return segment.id;
  });
}

/** Every segment, for pickers. */
export const listSegments = () => db.segment.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, description: true, rules: true } });

/** Who would get a message from this segment right now, for the composer preview. */
export async function audienceFor(segmentId: string) {
  const segment = await db.segment.findUnique({ where: { id: segmentId } });
  if (!segment) return null;
  const now = await getToday();
  const rules = readRules(segment);
  const [counts, people] = await Promise.all([countSegment(rules, now), listEligible(rules, now, db, 3)]);
  return {
    people: people.map((person) => ({ name: person.name, phone: person.phone })),
    eligible: counts.eligible,
    messagedRecently: counts.messagedRecently,
  };
}

export async function deleteSegment(actor: Actor, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const drafts = await tx.campaign.count({ where: { segmentId: id, status: 'DRAFT' } });
    if (drafts > 0) throw new UserError('A draft campaign uses this segment. Pick another segment there first.');
    const segment = await tx.segment.delete({ where: { id } });
    await audit(tx, actor, { action: 'segment.delete', entityType: 'segment', entityId: id, summary: `Deleted the segment ${segment.name}` });
  });
}

export const purchaseDay = (date: Date | null) => (date ? dateToDay(date) : null);
