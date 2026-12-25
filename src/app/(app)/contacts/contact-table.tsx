'use client';

import { useState } from 'react';
import type { ConsentStatus } from '@/generated/prisma/enums';
import { DialogButton, useRun } from '@/components/actions';
import { OptOutForm, RecordYesForm } from '@/components/consent-forms';
import { ConsentBadge, PersonLink, personName } from '@/components/people';
import { Badge, Button, cx, Table, Td, Th } from '@/components/ui';
import { controlClass } from '@/components/form';
import { formatDay } from '@/lib/dates';
import { count } from '@/lib/text';
import type { ContactFilter, ContactSelection } from '@/server/contacts';
import { changeContacts, removeContacts } from './actions';

export type ContactRow = { id: string; name: string | null; phone: string; tags: string[]; label: string | null; consent: ConsentStatus; inPhone: boolean; lastPurchase: string | null };
type Allowed = { consent: boolean; delete: boolean };

export function ContactTable({ rows, total, filter, tags, today, allowed }: { rows: ContactRow[]; total: number; filter: ContactFilter; tags: string[]; today: string; allowed: Allowed }) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [everyone, setEveryone] = useState(false);
  const clear = () => {
    setPicked(new Set());
    setEveryone(false);
  };
  // People can disappear from the page after a change, so only count those still here.
  const here = rows.filter((row) => picked.has(row.id));
  const selected = everyone ? total : here.length;
  const allHere = here.length === rows.length;

  function toggle(id: string) {
    setEveryone(false);
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  }
  const selection: ContactSelection = everyone ? { filter, expected: total } : { ids: here.map((row) => row.id) };

  return (
    <>
      <Table label="Customers">
        <thead>
          <tr>
            <Th className="w-px">
              <input type="checkbox" aria-label="Pick everyone on this page" checked={allHere} onChange={() => (allHere ? clear() : setPicked(new Set(rows.map((row) => row.id))))} className="block" />
            </Th>
            <Th>Name</Th>
            <Th className="max-md:hidden">Consent</Th>
            <Th className="max-md:hidden">Tags</Th>
            <Th className="max-lg:hidden">Last purchase</Th>
            <Th className="max-md:hidden">In our phone</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={cx((everyone || picked.has(row.id)) && 'bg-brass-soft')}>
              <Td><input type="checkbox" aria-label={`Pick ${personName(row)}`} checked={everyone || picked.has(row.id)} onChange={() => toggle(row.id)} className="mt-1 block" /></Td>
              <Td className="w-full md:w-auto">
                <PersonLink person={row} />
                <span className="mt-1.5 flex flex-wrap gap-1.5 md:hidden">
                  <ConsentBadge status={row.consent} />
                  {row.tags.slice(0, 3).map((tag) => <Badge key={tag}>{tag}</Badge>)}
                </span>
              </Td>
              <Td className="max-md:hidden"><ConsentBadge status={row.consent} /></Td>
              <Td className="max-md:hidden">
                <span className="flex max-w-64 flex-wrap gap-1.5">
                  {row.label && <Badge tone="brass">{row.label}</Badge>}
                  {row.tags.slice(0, 4).map((tag) => <Badge key={tag}>{tag}</Badge>)}
                  {row.tags.length > 4 && <span className="text-muted">+{row.tags.length - 4}</span>}
                </span>
              </Td>
              <Td className="whitespace-nowrap max-lg:hidden">{formatDay(row.lastPurchase)}</Td>
              <Td className="max-md:hidden">{row.inPhone ? 'Yes' : <span className="text-muted">No</span>}</Td>
            </tr>
          ))}
        </tbody>
      </Table>

      {selected > 0 && (
        <div className="sticky bottom-20 z-20 mt-4 rounded-card border border-ink bg-white p-3 shadow-lg lg:bottom-4" role="region" aria-label="Change the picked customers">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="font-semibold">{count(selected, 'customer')} picked</p>
            {allHere && !everyone && total > rows.length && <button type="button" className="underline underline-offset-4" onClick={() => setEveryone(true)}>Pick all {total.toLocaleString('en-US')}</button>}
            <button type="button" className="text-muted underline underline-offset-4" onClick={clear}>Clear</button>
            <div className="flex w-full flex-wrap gap-2 md:ml-auto md:w-auto">
              <TagsButton selection={selection} tags={tags} />
              <PhoneButton selection={selection} />
              {allowed.consent && (
                <DialogButton title={`Record a yes for ${count(selected, 'customer')}`} content={(close) => <RecordYesForm selection={selection} people={selected} today={today} onDone={() => { close(); clear(); }} />}>Record a yes</DialogButton>
              )}
              <DialogButton title={`Stop messages to ${count(selected, 'customer')}`} content={(close) => <OptOutForm selection={selection} people={selected} today={today} onDone={() => { close(); clear(); }} />}>Opt out</DialogButton>
              {allowed.delete && <DeleteButton selection={selection} people={selected} onDone={clear} />}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function TagsButton({ selection, tags }: { selection: ContactSelection; tags: string[] }) {
  const { pending, run } = useRun();
  const [added, setAdded] = useState('');
  const [removed, setRemoved] = useState('');
  return (
    <DialogButton
      title="Change tags"
      content={(close) => (
        <div className="space-y-6">
          <form onSubmit={(event) => { event.preventDefault(); run(() => changeContacts(selection, 'add-tags', added), () => { setAdded(''); close(); }); }}>
            <label className="block font-medium" htmlFor="add-tags">Add tags</label>
            <div className="mt-1 flex gap-2">
              <input id="add-tags" value={added} onChange={(event) => setAdded(event.target.value)} placeholder="VIP, Eid" list="known-tags" className={cx(controlClass, 'h-11 md:h-10')} />
              <Button type="submit" look="primary" disabled={pending || !added.trim()}>Add</Button>
            </div>
            <datalist id="known-tags">{tags.map((tag) => <option key={tag} value={tag} />)}</datalist>
          </form>
          {tags.length > 0 && (
            <form onSubmit={(event) => { event.preventDefault(); run(() => changeContacts(selection, 'remove-tag', removed), () => { setRemoved(''); close(); }); }}>
              <label className="block font-medium" htmlFor="remove-tag">Remove a tag</label>
              <div className="mt-1 flex gap-2">
                <select id="remove-tag" value={removed} onChange={(event) => setRemoved(event.target.value)} className={cx(controlClass, 'h-11 md:h-10')}>
                  <option value="">Pick a tag</option>
                  {tags.map((tag) => <option key={tag}>{tag}</option>)}
                </select>
                <Button type="submit" disabled={pending || !removed}>Remove</Button>
              </div>
            </form>
          )}
        </div>
      )}
    >
      Tags
    </DialogButton>
  );
}

function PhoneButton({ selection }: { selection: ContactSelection }) {
  const { pending, run } = useRun();
  const option = (close: () => void, kind: 'in-phone' | 'saved-our-number', value: string, label: string) => (
    <Button key={value} disabled={pending} className="flex-1" onClick={() => run(() => changeContacts(selection, kind, value), close)}>{label}</Button>
  );
  return (
    <DialogButton
      title="Saved numbers"
      content={(close) => (
        <div className="space-y-6">
          <div>
            <p className="font-medium">Are they in our phone&apos;s contacts?</p>
            <p className="mb-2 text-muted">Needed to add them to a broadcast list.</p>
            <div className="flex gap-2">{option(close, 'in-phone', 'yes', 'Yes')}{option(close, 'in-phone', 'no', 'No')}</div>
          </div>
          <div>
            <p className="font-medium">Did they save our number?</p>
            <p className="mb-2 text-muted">WhatsApp only delivers broadcasts to people who did.</p>
            <div className="flex gap-2">{option(close, 'saved-our-number', 'YES', 'Yes')}{option(close, 'saved-our-number', 'NO', 'No')}{option(close, 'saved-our-number', 'UNKNOWN', 'Not known')}</div>
          </div>
        </div>
      )}
    >
      Saved numbers
    </DialogButton>
  );
}

function DeleteButton({ selection, people, onDone }: { selection: ContactSelection; people: number; onDone: () => void }) {
  const { pending, run } = useRun();
  return (
    <DialogButton
      look="danger"
      title={`Delete ${count(people, 'customer')}?`}
      content={(close) => (
        <>
          <p>Their details, consent history, conversations and unsent messages are deleted for good. Opted-out numbers stay on the opt-out list, so nobody messages them by accident later.</p>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <Button onClick={close}>Go back</Button>
            <Button look="danger" disabled={pending} onClick={() => run(() => removeContacts(selection), () => { close(); onDone(); })}>Delete {count(people, 'customer')}</Button>
          </div>
        </>
      )}
    >
      Delete
    </DialogButton>
  );
}
