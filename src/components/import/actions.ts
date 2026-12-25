'use server';

import type { ActionResult } from '@/lib/action-result';
import { UserError } from '@/server/errors';
import { oneOf, text } from '@/server/form';
import { perform } from '@/server/guard';
import {
  cancelBatch, commitContacts, commitOptOuts, getBatch, previewContacts, previewOptOuts, saveChoices, uploadList,
} from '@/server/imports';
import { commitProducts, previewProducts } from '@/server/products';
import type { ImportKind } from '@/generated/prisma/client';

const KINDS = ['CONTACTS', 'OPT_OUTS', 'PRODUCTS'] as const;
const PERMISSION: Record<ImportKind, 'contacts.import' | 'optouts.import' | 'products.manage'> = {
  CONTACTS: 'contacts.import', OPT_OUTS: 'optouts.import', PRODUCTS: 'products.manage',
};
const KIND_OF = (kind: string): ImportKind => oneOf(kind, KINDS, 'CONTACTS')!;

export type PreviewRow = { row: number; outcome: string; title: string; detail: string | null; notes: string[] };
export type ImportPreview = {
  batchId: string;
  fileName: string;
  headers: string[];
  rowCount: number;
  mapping: Record<string, number | null>;
  options: Record<string, string | boolean>;
  rows: PreviewRow[];
  totals: { key: string; label: string; value: number }[];
  more: number;
};

const TOTAL_LABELS: Record<string, string> = {
  create: 'New', update: 'Updated', unchanged: 'No change', duplicate: 'Duplicate row', foreign: 'Foreign number', invalid: 'Cannot read',
  add: 'Will be added', already: 'Already on the list',
  agreed: 'Will be agreed', consentMissing: 'No consent recorded', optedOut: 'Opted out',
  created: 'Created', updated: 'Updated', removed: 'Hidden', failed: 'Failed',
};
const labels = (counts: Record<string, number>) =>
  Object.entries(counts).filter(([, value]) => typeof value === 'number').map(([key, value]) => ({ key, label: TOTAL_LABELS[key] ?? key, value }));

const SHOWN = 60;

async function buildPreview(kind: ImportKind, batchId: string): Promise<ImportPreview> {
  const batch = await getBatch(kind, batchId);
  if (!batch) throw new UserError('This upload has expired. Upload the file again.');
  const base = { batchId: batch.id, fileName: batch.fileName, headers: batch.headers as string[], rowCount: batch.rowCount };

  if (kind === 'CONTACTS') {
    const { choices, plan, totals } = await previewContacts(batch);
    return {
      ...base,
      mapping: choices.mapping as Record<string, number | null>,
      options: {
        includeForeign: choices.includeForeign, existing: choices.existing, addTags: choices.addTags.join(', '),
        savedInPhone: choices.savedInPhone, consentOn: choices.consent !== null,
        consentSource: choices.consent?.source ?? '', consentDate: choices.consent?.date ?? '', consentEvidence: choices.consent?.evidence ?? '',
      },
      rows: plan.slice(0, SHOWN).map((item) => ({
        row: item.row, outcome: item.outcome,
        title: (item.values.name ?? item.phone ?? item.rawPhone) || '(unreadable)',
        detail: item.values.name ? item.phone ?? item.rawPhone : null,
        notes: [
          ...item.notes,
          item.consent === 'agreed' ? 'Will be marked as agreed' : item.consent === 'opted_out' ? 'On the opt-out list' : '',
          item.newOptOut ? 'New opt-out' : '',
        ].filter(Boolean),
      })),
      totals: labels(totals),
      more: Math.max(0, plan.length - SHOWN),
    };
  }
  if (kind === 'OPT_OUTS') {
    const { choices, plan } = await previewOptOuts(batch);
    const counts: Record<string, number> = {};
    for (const item of plan) counts[item.outcome] = (counts[item.outcome] ?? 0) + 1;
    return {
      ...base,
      mapping: choices.mapping as Record<string, number | null>,
      options: {},
      rows: plan.slice(0, SHOWN).map((item) => ({
        row: item.row, outcome: item.outcome, title: (item.phone ?? item.rawPhone) || '(unreadable)',
        detail: item.keyword ? `“${item.keyword}”` : null,
        notes: [...item.notes, item.date ? `Asked on ${item.date}` : ''].filter(Boolean),
      })),
      totals: labels(counts),
      more: Math.max(0, plan.length - SHOWN),
    };
  }
  const { choices, products } = await previewProducts(batch);
  const counts: Record<string, number> = {};
  for (const item of products) counts[item.outcome] = (counts[item.outcome] ?? 0) + 1;
  return {
    ...base,
    mapping: choices.mapping as Record<string, number | null>,
    options: { fullList: choices.fullList },
    rows: products.slice(0, SHOWN).map((item) => ({
      row: item.row, outcome: item.outcome, title: item.values.name ?? '(no name)',
      detail: item.values.sku ?? null,
      notes: [...item.notes, item.changes.length ? `Changes: ${item.changes.join(', ')}` : '', item.mergedRows > 1 ? `${item.mergedRows} rows combined` : ''].filter(Boolean),
    })),
    totals: labels(counts),
    more: Math.max(0, products.length - SHOWN),
  };
}

export async function startImport(kind: string, data: FormData): Promise<ActionResult<{ batchId: string }>> {
  const which = KIND_OF(kind);
  return perform(PERMISSION[which], async (user) => {
    const file = data.get('file');
    if (!(file instanceof File) || file.size === 0) throw new UserError('Pick a file first.', { file: 'Pick a file first' });
    const batchId = await uploadList(user, which, file);
    return { data: { batchId } };
  });
}

export async function showPreview(kind: string, batchId: string): Promise<ActionResult<ImportPreview>> {
  const which = KIND_OF(kind);
  return perform(PERMISSION[which], async () => ({ data: await buildPreview(which, batchId) }));
}

/** Saves the column mapping and options, then shows the preview again. */
export async function updatePreview(kind: string, batchId: string, data: FormData): Promise<ActionResult<ImportPreview>> {
  const which = KIND_OF(kind);
  return perform(PERMISSION[which], async () => {
    const batch = await getBatch(which, batchId);
    if (!batch) throw new UserError('This upload has expired. Upload the file again.');
    const choices = batch.choices as Record<string, unknown>;
    const mapping: Record<string, number | null> = { ...(choices.mapping as Record<string, number | null>) };
    for (const key of data.keys()) {
      if (!key.startsWith('map_')) continue;
      const column = text(data, key);
      mapping[key.slice(4)] = column === '' ? null : Number(column);
    }
    let next: Record<string, unknown> = { ...choices, mapping };
    if (which === 'CONTACTS') {
      const consentOn = data.get('consentOn') === 'on';
      const source = text(data, 'consentSource').trim();
      const date = text(data, 'consentDate');
      if (consentOn && (source.length < 3 || !date)) {
        throw new UserError('Say where and when they agreed.', { consentSource: 'Say where they agreed', consentDate: 'Pick a date' });
      }
      next = {
        ...next,
        includeForeign: data.get('includeForeign') === 'on',
        existing: oneOf(text(data, 'existing'), ['fill', 'overwrite', 'skip'], 'fill'),
        addTags: text(data, 'addTags').split(/[,;\n]/).map((tag) => tag.trim()).filter(Boolean).slice(0, 20),
        savedInPhone: data.get('savedInPhone') === 'on',
        consent: consentOn ? { source, date, evidence: text(data, 'consentEvidence').trim() || null } : null,
      };
    } else if (which === 'PRODUCTS') {
      next = { ...next, fullList: data.get('fullList') === 'on' };
    }
    await saveChoices(which, batchId, next);
    return { data: await buildPreview(which, batchId), message: 'Preview updated' };
  });
}

export async function commitImport(kind: string, batchId: string): Promise<ActionResult> {
  const which = KIND_OF(kind);
  return perform(PERMISSION[which], async (user) => {
    if (which === 'CONTACTS') {
      const totals = await commitContacts(user, batchId);
      const parts = [totals.create ? `${totals.create} added` : '', totals.update ? `${totals.update} updated` : '', totals.invalid ? `${totals.invalid} skipped` : ''].filter(Boolean);
      return { message: parts.join(', ') || 'Nothing to change', href: '/contacts' };
    }
    if (which === 'OPT_OUTS') {
      const result = await commitOptOuts(user, batchId);
      return { message: `${result.added} added to the opt-out list`, href: '/opt-outs', phoneStep: result.listsOnPhone };
    }
    const run = await commitProducts(user, batchId);
    const parts = [run.created ? `${run.created} added` : '', run.updated ? `${run.updated} updated` : '', run.removed ? `${run.removed} hidden` : '', run.failed ? `${run.failed} failed` : ''].filter(Boolean);
    return { message: parts.join(', ') || 'Nothing to change', href: '/products' };
  });
}

export async function discardImport(kind: string, batchId: string): Promise<ActionResult> {
  const which = KIND_OF(kind);
  return perform(PERMISSION[which], async () => {
    await cancelBatch(which, batchId);
    return { message: 'Upload discarded' };
  });
}
