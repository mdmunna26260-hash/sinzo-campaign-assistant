'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { ConsentStatus, TaskStatus } from '@/generated/prisma/enums';
import { DialogButton } from '@/components/actions';
import { ActionForm, AreaField, SelectField, SubmitButton, TextField } from '@/components/form';
import { Filters, FilterSelect, SearchBox } from '@/components/filters';
import { TaskBadge } from '@/components/campaign-bits';
import { Badge, cx, Empty, Pages, Table, Td, Th } from '@/components/ui';
import { formatMoment } from '@/lib/dates';
import { formatPhone } from '@/lib/phone-format';
import { count } from '@/lib/text';
import { setTaskStatus, setTaskStatusByPhone } from '../actions';

type TaskRow = {
  id: string;
  status: TaskStatus;
  sentAt: Date | null;
  failureNote: string | null;
  orderRef: string | null;
  orderAmount: string | null;
  messageText: string;
  contact: { id: string; name: string | null; phone: string; inPhone: boolean; consentStatus: ConsentStatus } | null;
  listName: string | null;
};

/** Statuses a person may set by hand. Opt-outs come from consent, not from here. */
const SETTABLE = [
  { value: 'NOT_SENT', label: 'Not sent' },
  { value: 'SENT', label: 'Sent' },
  { value: 'DELIVERED', label: 'Delivered' },
  { value: 'REPLIED', label: 'Replied' },
  { value: 'ORDERED', label: 'Ordered' },
  { value: 'FAILED', label: 'Failed' },
];

const actionPath = (campaignId: string) => `/campaigns/${campaignId}`;

export function TaskTable({ campaignId, rows, total, pages, page, filter, statusOptions, listOptions, hasLists, mayUpdate, tz }: {
  campaignId: string;
  rows: TaskRow[];
  total: number;
  pages: number;
  page: number;
  filter: { status?: string; q?: string; listId?: string };
  statusOptions: readonly { value: string; label: string }[];
  listOptions: readonly { value: string; label: string }[];
  hasLists: boolean;
  mayUpdate: boolean;
  tz: string;
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const clear = () => setPicked(new Set());
  const here = rows.filter((row) => picked.has(row.id));
  const selected = here.length;
  const allHere = rows.length > 0 && here.length === rows.length;

  function toggle(id: string) {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  }

  return (
    <>
      {total > 0 && (
        <Filters action={actionPath(campaignId)}>
          <SearchBox value={filter.q ?? ''} label="Name or number" />
          <FilterSelect name="status" value={filter.status ?? ''} label="Any status" options={statusOptions} />
          {hasLists && <FilterSelect name="list" value={filter.listId ?? ''} label="All lists" options={listOptions} />}
        </Filters>
      )}

      {rows.length === 0 ? (
        <Empty title={total === 0 ? 'No send list yet' : 'Nobody matches'}>
          {total === 0 ? 'Start the campaign to write one message per person.' : 'Try another status or clear the search.'}
        </Empty>
      ) : (
        <>
          <Table label="Send list" className="min-w-[46rem]">
            <thead>
              <tr>
                {mayUpdate && (
                  <Th className="w-px">
                    <input
                      type="checkbox"
                      aria-label="Pick everyone on this page"
                      checked={allHere}
                      onChange={() => setPicked(allHere ? new Set() : new Set(rows.map((row) => row.id)))}
                      className="block"
                    />
                  </Th>
                )}
                <Th>Person</Th>
                <Th>Status</Th>
                <Th className="max-md:hidden">Sent</Th>
                <Th>Message</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className={cx(mayUpdate && picked.has(row.id) && 'bg-brass-soft')}>
                  {mayUpdate && (
                    <Td>
                      <input
                        type="checkbox"
                        aria-label={`Pick ${row.contact?.name ?? formatPhone(row.contact?.phone ?? '')}`}
                        checked={picked.has(row.id)}
                        onChange={() => toggle(row.id)}
                        className="mt-1 block"
                      />
                    </Td>
                  )}
                  <Td className="w-full md:w-auto">
                    {row.contact ? (
                      <>
                        <Link href={`/contacts/${row.contact.id}`} className="font-medium underline decoration-line underline-offset-4 hover:decoration-ink">
                          {row.contact.name ?? formatPhone(row.contact.phone)}
                        </Link>
                        <span className="block text-muted tabular-nums">{formatPhone(row.contact.phone)}</span>
                      </>
                    ) : (
                      <span className="text-muted">Customer deleted</span>
                    )}
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      <span className="md:hidden"><TaskBadge status={row.status} /></span>
                      {row.listName && <Badge>{row.listName}</Badge>}
                      {row.contact?.consentStatus === 'OPTED_OUT' && <Badge tone="danger">Opted out</Badge>}
                    </span>
                  </Td>
                  <Td><TaskBadge status={row.status} /></Td>
                  <Td className="whitespace-nowrap text-muted max-md:hidden">
                    {row.sentAt ? formatMoment(row.sentAt, tz) : '—'}
                    {row.orderAmount && <span className="block text-ink">Ordered · {row.orderAmount}{row.orderRef ? ` · ${row.orderRef}` : ''}</span>}
                    {row.failureNote && <span className="block text-danger">{row.failureNote}</span>}
                  </Td>
                  <Td className="max-w-md">
                    <span className="line-clamp-2 block" title={row.messageText}>{row.messageText}</span>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pages page={page} pages={pages} total={total} noun="messages" hrefFor={(to) => {
            const query = new URLSearchParams();
            if (filter.status) query.set('status', filter.status);
            if (filter.q) query.set('q', filter.q);
            if (filter.listId) query.set('list', filter.listId);
            if (to > 1) query.set('page', String(to));
            const text = query.toString();
            return text ? `${actionPath(campaignId)}?${text}` : actionPath(campaignId);
          }} />
        </>
      )}

      {mayUpdate && selected > 0 && (
        <div className="sticky bottom-20 z-20 mt-4 rounded-card border border-ink bg-white p-3 shadow-lg lg:bottom-4" role="region" aria-label="Change the picked messages">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="font-semibold">{count(selected, 'message')} picked</p>
            <button type="button" className="text-muted underline underline-offset-4" onClick={clear}>Clear</button>
            <div className="ml-auto flex flex-wrap gap-2">
              <DialogButton
                title={`Update ${count(selected, 'message')}`}
                content={(close) => (
                  <ActionForm action={setTaskStatus.bind(null, campaignId, here.map((row) => row.id))} onDone={() => { close(); clear(); }} className="space-y-4">
                    <StatusFields />
                    <SubmitButton className="w-full" busy="Saving…">Update {count(selected, 'message')}</SubmitButton>
                  </ActionForm>
                )}
              >
                Change status
              </DialogButton>
              <DialogButton
                title="Update by pasted numbers"
                content={(close) => (
                  <ActionForm action={setTaskStatusByPhone.bind(null, campaignId)} onDone={() => { close(); clear(); }} className="space-y-4">
                    <AreaField
                      label="Numbers" name="phones" rows={6} required
                      hint="One per line. Everyone here whose number matches gets the new status."
                      placeholder={'01712345678\n01898765432'}
                    />
                    <StatusFields />
                    <SubmitButton className="w-full" busy="Saving…">Update by number</SubmitButton>
                  </ActionForm>
                )}
              >
                Paste numbers
              </DialogButton>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** The status being set, with the fields that status needs. */
function StatusFields() {
  const [status, setStatus] = useState('SENT');
  return (
    <>
      <SelectField label="Set status to" name="status" value={status} onChange={(event) => setStatus(event.target.value)}>
        {SETTABLE.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </SelectField>
      {status === 'FAILED' && <TextField label="Why it failed" name="note" optional maxLength={200} placeholder="Not on WhatsApp" />}
      {status === 'ORDERED' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Order number" name="orderRef" optional maxLength={60} />
          <TextField label="Amount" name="orderAmount" optional inputMode="decimal" placeholder="1400" />
        </div>
      )}
    </>
  );
}
