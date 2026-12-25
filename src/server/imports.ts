import { Prisma, type AppSettings, type ImportBatch, type ImportKind } from '@/generated/prisma/client';
import {
  countPlan,
  planContactImport,
  planOptOutImport,
  type ExistingContact,
  type ImportTotals,
  type PlannedContact,
  type PlannedOptOut,
} from '@/lib/contact-import';
import { dateToDay, dayToDate, today, type Day } from '@/lib/dates';
import {
  contactChoicesSchema,
  firstContactChoices,
  firstOptOutChoices,
  firstProductChoices,
  optOutChoicesSchema,
  productChoicesSchema,
  type ContactChoices,
  type OptOutChoices,
  type ProductChoices,
} from '@/lib/import-choices';
import { findPhoneColumn, normalizePhone } from '@/lib/phone';
import { count } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { lockOptOuts, recordOptOuts } from './consent';
import { chunk, db, LONG_TRANSACTION, type Tx } from './db';
import { UserError } from './errors';
import { parseTable, UPLOAD_LIMITS } from './files/parse-table';
import { getSettings } from './settings';

type StoredRows = { cells: string[][]; numbers: number[] };

const FIRST_CHOICES = { CONTACTS: firstContactChoices, OPT_OUTS: firstOptOutChoices, PRODUCTS: firstProductChoices };
const CHOICES_SCHEMA = { CONTACTS: contactChoicesSchema, OPT_OUTS: optOutChoicesSchema, PRODUCTS: productChoicesSchema };

/** Unfinished uploads hold customer data, so they are emptied after a day. */
export const PREVIEW_HOURS = 24;

export async function uploadList(actor: Actor, kind: ImportKind, file: File): Promise<string> {
  if (!(file instanceof File) || file.size === 0) throw new UserError('Pick a file first.', { file: 'Pick a file first' });
  if (file.size > UPLOAD_LIMITS.bytes) throw new UserError('Files can be up to 5 MB. Split this one and import the parts.');
  const settings = await getSettings();
  const table = await parseTable(Buffer.from(await file.arrayBuffer()), settings);
  const rows: StoredRows = { cells: table.rows, numbers: table.rowNumbers };
  const choices = FIRST_CHOICES[kind](table.headers);
  if ('phone' in choices.mapping) choices.mapping.phone ??= findPhoneColumn(table.rows, settings);
  const batch = await db.importBatch.create({
    data: {
      kind,
      fileName: file.name.slice(0, 200),
      headers: table.headers,
      rows,
      rowCount: table.rows.length,
      choices,
      createdById: actor.id,
    },
  });
  return batch.id;
}

export async function getBatch(kind: ImportKind, id: string): Promise<ImportBatch | null> {
  return db.importBatch.findFirst({ where: { id, kind } });
}

export async function saveChoices(kind: ImportKind, id: string, choices: unknown): Promise<void> {
  const parsed = CHOICES_SCHEMA[kind].parse(choices);
  const { count: saved } = await db.importBatch.updateMany({ where: { id, kind, status: 'PREVIEW' }, data: { choices: parsed } });
  if (saved === 0) throw new UserError('This import is already finished or has expired. Upload the file again.');
}

export async function cancelBatch(kind: ImportKind, id: string): Promise<void> {
  await db.importBatch.updateMany({ where: { id, kind, status: 'PREVIEW' }, data: { status: 'CANCELLED', rows: Prisma.DbNull } });
}

/** Marks the batch as done and hands over its rows. A second click finds nothing to do. */
export async function takeBatch(tx: Tx, kind: ImportKind, id: string): Promise<ImportBatch> {
  const { count: taken } = await tx.importBatch.updateMany({
    where: { id, kind, status: 'PREVIEW' },
    data: { status: 'COMMITTED', committedAt: new Date() },
  });
  const batch = taken === 1 ? await tx.importBatch.findUnique({ where: { id } }) : null;
  if (!batch?.rows) throw new UserError('This import is already finished or has expired. Upload the file again.');
  return batch;
}

export async function finishBatch(tx: Tx, id: string, totals: Prisma.InputJsonValue): Promise<void> {
  await tx.importBatch.update({ where: { id }, data: { rows: Prisma.DbNull, totals } });
}

export const storedRows = (batch: ImportBatch): StoredRows => (batch.rows as StoredRows | null) ?? { cells: [], numbers: [] };

// ------------------------------------------------------------ contacts ---

/** Loads only the customers and opt-outs whose numbers appear in this file. */
async function findExisting(tx: Tx, rows: StoredRows, column: number | null, settings: AppSettings) {
  const phones = new Set<string>();
  if (column !== null) {
    for (const row of rows.cells) {
      const phone = normalizePhone(row[column], settings);
      if (phone.ok) phones.add(phone.e164);
    }
  }
  const existing = new Map<string, ExistingContact>();
  const suppressed = new Set<string>();
  for (const part of chunk([...phones], 5000)) {
    for (const contact of await tx.contact.findMany({ where: { phone: { in: part } } })) {
      existing.set(contact.phone, {
        ...contact,
        consentDate: contact.consentDate ? dateToDay(contact.consentDate) : null,
        lastPurchaseOn: contact.lastPurchaseOn ? dateToDay(contact.lastPurchaseOn) : null,
      });
    }
    for (const entry of await tx.suppression.findMany({ where: { phone: { in: part } }, select: { phone: true } })) suppressed.add(entry.phone);
  }
  return { existing, suppressed };
}

export type ContactPreview = { choices: ContactChoices; plan: PlannedContact[]; totals: ImportTotals; now: Day };

async function buildContactPlan(tx: Tx, batch: ImportBatch, settings: AppSettings): Promise<ContactPreview> {
  const choices = contactChoicesSchema.parse(batch.choices);
  const rows = storedRows(batch);
  const now = today(settings.timezone);
  const { existing, suppressed } = await findExisting(tx, rows, choices.mapping.phone, settings);
  const plan = planContactImport(
    rows.cells,
    choices.mapping,
    { ...choices, includeForeign: choices.includeForeign || settings.allowForeignNumbers, defaultCountry: settings.defaultCountry, demoData: settings.demoData, today: now },
    existing,
    suppressed,
    rows.numbers,
  );
  return { choices, plan, totals: countPlan(plan), now };
}

export async function previewContacts(batch: ImportBatch): Promise<ContactPreview> {
  return buildContactPlan(db, batch, await getSettings());
}

export async function commitContacts(actor: Actor, batchId: string): Promise<ImportTotals> {
  const settings = await getSettings();
  return db.$transaction(async (tx) => {
    await lockOptOuts(tx);
    const batch = await takeBatch(tx, 'CONTACTS', batchId);
    const { choices, plan, totals, now } = await buildContactPlan(tx, batch, settings);
    if (choices.mapping.phone === null) throw new UserError('Pick the column that holds the phone numbers.');
    if (choices.consent && choices.consent.date > now) throw new UserError('The date they agreed is in the future.');

    const creates = plan.filter((row) => row.outcome === 'create');
    const updates = plan.filter((row) => row.outcome === 'update');
    if (creates.length + updates.length === 0) throw new UserError('Nothing in this file is new, so there is nothing to import.');

    const ids = new Map<string, string>();
    for (const part of chunk(creates, 1000)) {
      const made = await tx.contact.createManyAndReturn({
        data: part.map((row) => ({
          phone: row.phone!,
          name: row.values.name, tags: row.values.tags, segmentLabel: row.values.segmentLabel, notes: row.values.notes,
          lastPurchaseOn: row.values.lastPurchaseOn ? dayToDate(row.values.lastPurchaseOn) : null,
          inPhone: row.values.inPhone,
          consentStatus: row.newConsent ? ('OPTED_IN' as const) : row.consent === 'opted_out' && !row.newOptOut ? ('OPTED_OUT' as const) : ('UNKNOWN' as const),
          consentSource: row.newConsent?.source ?? null,
          consentDate: row.newConsent ? dayToDate(row.newConsent.date) : null,
          importBatchId: batch.id,
        })),
        select: { id: true, phone: true },
      });
      made.forEach((contact) => ids.set(contact.phone, contact.id));
    }

    for (const part of chunk(updates, 1000)) {
      const values = JSON.stringify(part.map((row) => ({ id: row.contactId, ...row.values })));
      await tx.$executeRaw`
        UPDATE "Contact" c SET
          "name" = v."name", "tags" = ARRAY(SELECT jsonb_array_elements_text(v."tags")), "segmentLabel" = v."segmentLabel",
          "notes" = v."notes", "lastPurchaseOn" = v."lastPurchaseOn", "inPhone" = v."inPhone", "updatedAt" = now()
        FROM jsonb_to_recordset(${values}::jsonb)
          AS v("id" text, "name" text, "tags" jsonb, "segmentLabel" text, "notes" text, "lastPurchaseOn" date, "inPhone" boolean)
        WHERE c."id" = v."id"`;
      const agreed = part.filter((row) => row.newConsent);
      if (agreed.length > 0) {
        const consent = JSON.stringify(agreed.map((row) => ({ id: row.contactId, source: row.newConsent!.source, date: row.newConsent!.date })));
        await tx.$executeRaw`
          UPDATE "Contact" c SET "consentStatus" = 'OPTED_IN', "consentSource" = v."source", "consentDate" = v."date", "updatedAt" = now()
          FROM jsonb_to_recordset(${consent}::jsonb) AS v("id" text, "source" text, "date" date)
          WHERE c."id" = v."id"`;
      }
    }

    const idOf = (row: PlannedContact) => row.contactId ?? ids.get(row.phone!)!;
    const record = (row: PlannedContact, event: Pick<Prisma.ConsentEventCreateManyInput, 'status' | 'source' | 'occurredOn' | 'evidence'>) => ({
      ...event, contactId: idOf(row), via: 'IMPORT' as const, recordedById: actor.id, importBatchId: batch.id,
    });
    const events: Prisma.ConsentEventCreateManyInput[] = [];
    for (const row of [...creates, ...updates]) {
      if (row.newConsent) {
        const { source, date, evidence } = row.newConsent;
        events.push(record(row, { status: 'OPTED_IN', source, occurredOn: dayToDate(date), evidence }));
      } else if (row.outcome === 'create' && row.consent === 'opted_out' && !row.newOptOut) {
        events.push(record(row, { status: 'OPTED_OUT', source: 'Was already on the opt-out list', occurredOn: dayToDate(now) }));
      }
    }
    for (const part of chunk(events, 1000)) await tx.consentEvent.createMany({ data: part });

    const optOuts = plan.filter((row) => row.newOptOut);
    if (optOuts.length > 0) {
      await recordOptOuts(
        tx, actor,
        optOuts.map((row) => ({ phone: row.phone!, reason: 'OTHER' as const, note: `From ${batch.fileName}, row ${row.row}` })),
        { via: 'IMPORT', today: now, importBatchId: batch.id },
      );
    }

    await finishBatch(tx, batch.id, totals);
    await audit(tx, actor, {
      action: 'contacts.import', entityType: 'import', entityId: batch.id,
      summary: `Imported ${batch.fileName}: ${count(totals.create, 'customer')} added, ${totals.update} updated`,
      meta: { ...totals, consent: choices.consent ? { source: choices.consent.source, date: choices.consent.date } : null },
    });
    return totals;
  }, LONG_TRANSACTION);
}

// ------------------------------------------------------------- opt-outs ---

export type OptOutPreview = { choices: OptOutChoices; plan: PlannedOptOut[]; now: Day };

async function buildOptOutPlan(tx: Tx, batch: ImportBatch, settings: AppSettings): Promise<OptOutPreview> {
  const choices = optOutChoicesSchema.parse(batch.choices);
  const rows = storedRows(batch);
  const now = today(settings.timezone);
  const { suppressed } = await findExisting(tx, rows, choices.mapping.phone, settings);
  const plan = planOptOutImport(
    rows.cells, choices.mapping,
    { defaultCountry: settings.defaultCountry, demoData: settings.demoData, today: now, keywords: settings.optOutKeywords },
    suppressed, rows.numbers,
  );
  return { choices, plan, now };
}

export async function previewOptOuts(batch: ImportBatch): Promise<OptOutPreview> {
  return buildOptOutPlan(db, batch, await getSettings());
}

export async function commitOptOuts(actor: Actor, batchId: string): Promise<{ added: number; listsOnPhone: string[] }> {
  const settings = await getSettings();
  return db.$transaction(async (tx) => {
    await lockOptOuts(tx);
    const batch = await takeBatch(tx, 'OPT_OUTS', batchId);
    const { plan, now } = await buildOptOutPlan(tx, batch, settings);
    const rows = plan.filter((row) => row.outcome === 'add');
    if (rows.length === 0) throw new UserError('Every number in this file is already on your opt-out list.');
    const result = await recordOptOuts(
      tx, actor,
      rows.map((row) => ({ phone: row.phone!, reason: row.keyword ? ('KEYWORD' as const) : ('ASKED' as const), keyword: row.keyword, note: row.note, date: row.date })),
      { via: 'IMPORT', today: now, importBatchId: batch.id },
    );
    await finishBatch(tx, batch.id, { added: result.added });
    return result;
  }, LONG_TRANSACTION);
}

export const readProductChoices = (batch: ImportBatch): ProductChoices => productChoicesSchema.parse(batch.choices);
