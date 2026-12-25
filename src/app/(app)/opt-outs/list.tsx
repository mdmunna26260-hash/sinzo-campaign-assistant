'use client';

import Link from 'next/link';
import { DialogButton } from '@/components/actions';
import { addOptOut } from '@/app/(app)/contacts/actions';
import { ActionForm, AreaField, SelectField, SubmitButton, TextField } from '@/components/form';
import { LiftForm } from '@/components/consent-forms';
import { Badge, Table, Td, Th } from '@/components/ui';
import { OPT_OUT_REASONS, VIA_NAMES } from '@/lib/labels';
import { formatPhone } from '@/lib/phone-format';
import type { OptOutReason, RecordVia } from '@/generated/prisma/enums';

type Row = {
  id: string;
  phone: string;
  date: string;
  reason: OptOutReason;
  keyword: string | null;
  note: string | null;
  via: RecordVia;
  contact: { id: string; name: string | null } | null;
};

export function OptOutList({ rows, mayLift }: { rows: Row[]; mayLift: boolean }) {
  return (
    <>
      <Table label="Opt-out list">
        <thead>
          <tr>
            <Th>Number</Th>
            <Th>When</Th>
            <Th>Why</Th>
            <Th className="max-md:hidden">Note</Th>
            <Th className="max-lg:hidden">How it came in</Th>
            <Th className="w-px"><span className="sr-only">Actions</span></Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <Td className="whitespace-nowrap">
                {row.contact ? (
                  <Link href={`/contacts/${row.contact.id}`} className="font-medium underline decoration-line underline-offset-4 hover:decoration-ink">
                    {row.contact.name ?? formatPhone(row.phone)}
                  </Link>
                ) : (
                  <span className="tabular-nums">{formatPhone(row.phone)}</span>
                )}
                {row.contact?.name && <span className="block text-muted tabular-nums">{formatPhone(row.phone)}</span>}
              </Td>
              <Td className="whitespace-nowrap">{row.date}</Td>
              <Td>
                {row.keyword ? <Badge tone="danger">“{row.keyword}”</Badge> : OPT_OUT_REASONS[row.reason]}
                <span className="mt-1 block text-sm text-muted md:hidden">{VIA_NAMES[row.via]}</span>
              </Td>
              <Td className="max-md:hidden"><span className="block max-w-72 break-words">{row.note ?? <span className="text-muted">—</span>}</span></Td>
              <Td className="max-lg:hidden text-muted">{VIA_NAMES[row.via]}</Td>
              <Td className="text-right">
                {mayLift && (
                  <DialogButton title="Take off the opt-out list" content={(close) => <LiftForm suppressionId={row.id} onDone={close} />}>
                    Take off
                  </DialogButton>
                )}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="mt-3 max-w-3xl text-muted">
        Also take these people out of your phone&apos;s contacts and broadcast lists. WhatsApp asks businesses to delete people who want that,
        and a broadcast only reaches someone who has saved your number anyway.
      </p>
    </>
  );
}

/** Adding a number by hand, for someone who is not a customer. */
export function AddOptOutButton({ today }: { today: string }) {
  return (
    <DialogButton
      look="primary"
      title="Add a number to the opt-out list"
      content={(close) => (
        <ActionForm action={addOptOut} onDone={close} className="space-y-4">
          <TextField label="WhatsApp number" name="phone" type="tel" placeholder="01712-345678" autoComplete="off" required />
          <ReasonField today={today} />
          <SubmitButton className="w-full" busy="Saving…">Add to the list</SubmitButton>
        </ActionForm>
      )}
    >
      Add a number
    </DialogButton>
  );
}

function ReasonField({ today }: { today: string }) {
  return (
    <>
      <SelectField label="Why" name="reason" defaultValue="ASKED">
        <option value="ASKED">Asked to stop</option>
        <option value="KEYWORD">Wrote STOP or a similar word</option>
        <option value="BLOCKED">Blocked us</option>
        <option value="OTHER">Other reason</option>
      </SelectField>
      <TextField label="When" name="date" type="date" defaultValue={today} max={today} required />
      <AreaField label="Note" name="note" optional rows={2} maxLength={500} />
    </>
  );
}
