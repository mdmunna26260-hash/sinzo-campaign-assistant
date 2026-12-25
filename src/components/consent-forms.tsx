'use client';

import { recordYes, removeYes, stopMessaging, takeOffList } from '@/app/(app)/contacts/actions';
import { CONSENT_SOURCES } from '@/lib/consent';
import type { ContactSelection } from '@/server/contacts';
import { ActionForm, AreaField, SelectField, SubmitButton, TextField } from './form';

type Done = { onDone: () => void };

export function RecordYesForm({ selection, today, people = 1, onDone }: { selection: ContactSelection; today: string; people?: number } & Done) {
  return (
    <ActionForm action={recordYes.bind(null, selection)} onDone={onDone} className="space-y-4">
      <p>Only record a yes that {people === 1 ? 'they' : 'each of them'} clearly gave to getting messages. A past order or a saved number does not count.</p>
      <TextField label="Where they agreed" name="source" list="consent-sources" placeholder="Website form" maxLength={120} required />
      <datalist id="consent-sources">{CONSENT_SOURCES.map((source) => <option key={source} value={source} />)}</datalist>
      <TextField label="When they agreed" name="date" type="date" max={today} required />
      <TextField label="Where the proof is" name="evidence" optional placeholder="Google Form responses, row 41" maxLength={300} />
      <SubmitButton className="w-full" busy="Saving…">Record this yes</SubmitButton>
    </ActionForm>
  );
}

export function OptOutForm({ selection, today, people = 1, onDone }: { selection: ContactSelection; today: string; people?: number } & Done) {
  return (
    <ActionForm action={stopMessaging.bind(null, selection)} onDone={onDone} className="space-y-4">
      <p>{people === 1 ? 'This number goes' : `These ${people} numbers go`} on your opt-out list. Unsent messages stop, and no later import can bring them back.</p>
      <SelectField label="Why" name="reason" defaultValue="ASKED">
        <option value="ASKED">Asked to stop</option>
        <option value="KEYWORD">Wrote STOP or a similar word</option>
        <option value="BLOCKED">Blocked us</option>
        <option value="OTHER">Other reason</option>
      </SelectField>
      <TextField label="When" name="date" type="date" defaultValue={today} max={today} required />
      <AreaField label="Note" name="note" optional rows={2} maxLength={500} />
      <SubmitButton look="danger" className="w-full" busy="Saving…">Add to opt-out list</SubmitButton>
    </ActionForm>
  );
}

export function RemoveYesForm({ contactId, onDone }: { contactId: string } & Done) {
  return (
    <ActionForm action={removeYes.bind(null, contactId)} onDone={onDone} className="space-y-4">
      <p>For a yes that was recorded by mistake. Unsent messages to this customer stop. If they asked for no more messages, use the opt-out list instead.</p>
      <TextField label="What went wrong" name="reason" placeholder="Recorded for the wrong person" maxLength={300} required />
      <SubmitButton className="w-full" busy="Saving…">Remove the yes</SubmitButton>
    </ActionForm>
  );
}

export function LiftForm({ suppressionId, onDone }: { suppressionId: string } & Done) {
  return (
    <ActionForm action={takeOffList.bind(null, suppressionId)} onDone={onDone} className="space-y-4">
      <SelectField label="Why it comes off the list" name="kind" defaultValue="again" hint="After a mistake, an earlier yes counts again. Otherwise it is gone, and you need to record a new one.">
        <option value="again">They want messages again</option>
        <option value="mistake">It was put on the list by mistake</option>
      </SelectField>
      <TextField label="What happened" name="reason" placeholder="Asked on WhatsApp to be added again" maxLength={300} required />
      <SubmitButton className="w-full" busy="Saving…">Take off the list</SubmitButton>
    </ActionForm>
  );
}
