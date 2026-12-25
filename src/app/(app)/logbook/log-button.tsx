'use client';

import { DialogButton } from '@/components/actions';
import { ActionForm, AreaField, SelectField, SubmitButton, TextField } from '@/components/form';
import { OUTCOME_NAMES, OUTCOME_VALUES } from '@/lib/labels';
import { logByNumber } from '../contacts/actions';

/** Opens the logbook form. Lives here so the closure stays on the client. */
export function LogButton({ today, campaigns }: { today: string; campaigns: { id: string; name: string }[] }) {
  return (
    <DialogButton
      look="primary"
      title="Log a conversation"
      content={(close) => (
        <ActionForm action={logByNumber} onDone={close} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="WhatsApp number" name="phone" type="tel" placeholder="01712-345678" autoComplete="off" required hint="If the number is new, a customer is created." />
            <TextField label="Name, if they are new" name="name" optional maxLength={120} autoComplete="off" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="When" name="happenedOn" type="date" defaultValue={today} max={today} required />
            <SelectField label="What happened" name="outcome" defaultValue="ANSWERED">
              {OUTCOME_VALUES.map((value) => <option key={value} value={value}>{OUTCOME_NAMES[value]}</option>)}
            </SelectField>
          </div>
          <AreaField label="What was said and agreed" name="summary" rows={3} maxLength={2000} required hint="A short summary. The message itself stays in WhatsApp." />
          {campaigns.length > 0 && (
            <SelectField label="About this campaign" name="campaignId" optional defaultValue="">
              <option value="">Not about a campaign</option>
              {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
            </SelectField>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Follow up on" name="followUpOn" optional type="date" min={today} />
            <TextField label="Follow-up note" name="followUpNote" optional maxLength={300} />
          </div>
          <SubmitButton className="w-full" busy="Saving…">Log it</SubmitButton>
        </ActionForm>
      )}
    >
      Log a conversation
    </DialogButton>
  );
}
