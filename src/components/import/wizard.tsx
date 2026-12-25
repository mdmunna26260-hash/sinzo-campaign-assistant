'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';
import type { BadgeTone } from '@/components/ui';
import { ActionButton, useRun } from '@/components/actions';
import { ActionForm, CheckField, SelectField, TextField, call } from '@/components/form';
import { Badge, Button, ButtonLink, Card, Notice, Table, Td, Th, num } from '@/components/ui';
import { CONTACT_FIELDS, OPT_OUT_FIELDS, PRODUCT_FIELDS } from '@/lib/columns';
import { count } from '@/lib/text';
import type { FieldSpec } from '@/lib/columns';
import { commitImport, discardImport, showPreview, startImport, updatePreview, type ImportPreview } from './actions';

type Kind = 'CONTACTS' | 'OPT_OUTS' | 'PRODUCTS';

const FIELDS: Record<Kind, readonly FieldSpec[]> = { CONTACTS: CONTACT_FIELDS, OPT_OUTS: OPT_OUT_FIELDS, PRODUCTS: PRODUCT_FIELDS };

const TONES: Record<string, BadgeTone> = {
  create: 'ok', add: 'ok', update: 'brass', unchanged: 'plain', already: 'plain',
  duplicate: 'warn', foreign: 'warn', invalid: 'danger', failed: 'danger',
};

const OUTCOME_NAMES: Record<string, string> = {
  create: 'New', update: 'Update', unchanged: 'No change', duplicate: 'Duplicate', foreign: 'Foreign', invalid: 'Cannot read',
  add: 'Add', already: 'Already there',
};

/** Upload, check the columns, then import. The file is never sent anywhere but this app. */
export function ImportWizard({ kind, backHref, lead }: { kind: Kind; backHref: string; lead: string }) {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [consentOn, setConsentOn] = useState(false);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const { run: discard } = useRun();

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(async () => {
      const started = await call(() => startImport(kind, data));
      if (!started.ok || !started.data) return;
      const shown = await call(() => showPreview(kind, started.data!.batchId));
      if (shown.ok && shown.data) {
        setPreview(shown.data);
        setConsentOn(Boolean(shown.data.options.consentOn));
      }
    });
  }

  if (!preview) {
    return (
      <Card className="max-w-2xl p-5 md:p-6">
        <p className="text-muted">{lead}</p>
        <form onSubmit={upload} className="mt-4 space-y-4">
          <div>
            <label htmlFor="file" className="mb-1 block font-medium">File</label>
            <input id="file" name="file" type="file" accept=".csv,.xlsx,.xls,text/csv" required className="block w-full text-sm file:mr-3 file:cursor-pointer file:rounded-control file:border file:border-edge file:bg-white file:px-4 file:py-2.5 file:text-base file:font-medium hover:file:bg-sunk" />
            <p className="mt-1 text-sm text-muted">CSV or Excel, up to 5 MB and {num(20000)} rows. Nothing is saved until you confirm.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" look="primary" disabled={pending}>{pending ? 'Reading the file…' : 'Preview the import'}</Button>
            <ButtonLink href={backHref} look="secondary">Cancel</ButtonLink>
          </div>
        </form>
      </Card>
    );
  }

  const fields = FIELDS[kind];

  return (
    <div className="space-y-6">
      <Notice title={preview.fileName}>
        {count(preview.rowCount, 'row')} in the file, {preview.headers.length} columns. Check the columns below — nothing is saved until you press Import.
      </Notice>

      <Card className="p-4 md:p-5">
        <h2 className="font-semibold">Which column is which</h2>
        <ActionForm action={updatePreview.bind(null, kind, preview.batchId)} className="mt-3 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {fields.map((field) => (
              <SelectField
                key={field.key}
                label={<>{field.label}{field.required && <span className="text-danger"> *</span>}</>}
                name={`map_${field.key}`}
                defaultValue={preview.mapping[field.key] === null || preview.mapping[field.key] === undefined ? '' : String(preview.mapping[field.key])}
                hint={field.required ? 'Needed' : undefined}
              >
                <option value="">— not in this file —</option>
                {preview.headers.map((header, index) => (
                  <option key={index} value={String(index)}>{header || `Column ${index + 1}`}</option>
                ))}
              </SelectField>
            ))}
          </div>

          {kind === 'CONTACTS' && (
            <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
              <SelectField label="Customers already here" name="existing" defaultValue={String(preview.options.existing ?? 'fill')}>
                <option value="fill">Fill in what is missing</option>
                <option value="overwrite">Overwrite with the file</option>
                <option value="skip">Leave them alone</option>
              </SelectField>
              <TextField label="Add these tags to everyone" name="addTags" optional defaultValue={String(preview.options.addTags ?? '')} placeholder="Eid import" hint="Separate with commas" />
              <CheckField label="Numbers from another country are allowed" name="includeForeign" defaultChecked={Boolean(preview.options.includeForeign)} hint="By default they are skipped and shown in the preview" />
              <CheckField label="Everyone is saved in our phone's contacts" name="savedInPhone" defaultChecked={Boolean(preview.options.savedInPhone)} />
              <div className="sm:col-span-2 border-t border-line pt-4">
                <CheckField
                  label="Record a yes for rows that agreed"
                  name="consentOn"
                  checked={consentOn}
                  onChange={(event) => setConsentOn(event.target.checked)}
                  hint="Only if your file has no consent columns of its own. An old order is not a yes."
                />
                {consentOn && (
                  <div className="mt-3 grid gap-4 sm:grid-cols-3">
                    <TextField label="Where they agreed" name="consentSource" defaultValue={String(preview.options.consentSource ?? '')} placeholder="Website form" required />
                    <TextField label="When" name="consentDate" type="date" defaultValue={String(preview.options.consentDate ?? '')} required />
                    <TextField label="Proof" name="consentEvidence" optional defaultValue={String(preview.options.consentEvidence ?? '')} />
                  </div>
                )}
              </div>
            </div>
          )}

          {kind === 'PRODUCTS' && (
            <div className="border-t border-line pt-4">
              <CheckField
                label="This file has every product"
                name="fullList"
                defaultChecked={Boolean(preview.options.fullList)}
                hint="Products missing from the file are hidden, so they stop appearing in messages."
              />
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={pending}>{pending ? 'Updating…' : 'Update preview'}</Button>
            <Button type="button" look="quiet" onClick={() => discard(() => discardImport(kind, preview.batchId), () => setPreview(null))}>
              Discard
            </Button>
            <Link href={backHref} className="text-muted underline decoration-line underline-offset-4 hover:text-ink">Back without importing</Link>
          </div>
        </ActionForm>
      </Card>

      <div className="flex flex-wrap gap-2">
        {preview.totals.map((total) => (
          <span key={total.key} className="rounded-control border border-line bg-white px-3 py-1.5 text-sm">
            <span className="font-medium tabular-nums">{num(total.value)}</span> {total.label}
          </span>
        ))}
      </div>

      <Table label="Preview" className="min-w-[40rem]">
        <thead>
          <tr>
            <Th className="w-px">Row</Th>
            <Th>What happens</Th>
            <Th>Details</Th>
          </tr>
        </thead>
        <tbody>
          {preview.rows.map((row) => (
            <tr key={row.row}>
              <Td className="tabular-nums text-muted">{row.row}</Td>
              <Td>
                <Badge tone={TONES[row.outcome] ?? 'plain'}>{OUTCOME_NAMES[row.outcome] ?? row.outcome}</Badge>
                <span className="mt-1 block font-medium break-words">{row.title}</span>
              </Td>
              <Td>
                {row.detail && <span className="block tabular-nums">{row.detail}</span>}
                {row.notes.map((note) => <span key={note} className="block text-sm text-muted">{note}</span>)}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      {preview.more > 0 && <p className="text-muted">And {count(preview.more, 'more row')} — only the first {preview.rows.length} are shown.</p>}

      <div className="flex flex-wrap gap-3">
        <ActionButton
          look="primary"
          action={() => commitImport(kind, preview.batchId)}
          confirm={{
            title: `Import ${count(preview.rowCount, 'row')}?`,
            body: 'What the preview shows is what gets saved. This cannot be undone from here.',
            button: 'Import',
          }}
          onDone={() => router.push(backHref)}
        >
          Import {count(preview.rowCount, 'row')}
        </ActionButton>
        <ButtonLink href={backHref} look="secondary">Cancel</ButtonLink>
      </div>
    </div>
  );
}
