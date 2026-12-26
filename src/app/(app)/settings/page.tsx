import type { Metadata } from 'next';
import { ActionForm, CheckField, SubmitButton, TextField } from '@/components/form';
import { Card, Notice, PageHeader, Section } from '@/components/ui';
import { requireUser } from '@/server/guard';
import { getSettings } from '@/server/settings';
import { saveFeedForm, saveSection } from './actions';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  await requireUser('settings.manage');
  const s = await getSettings();

  return (
    <div className="max-w-3xl">
      <PageHeader title="Settings">These apply to everyone using this app.</PageHeader>

      <Notice className="mb-8" title="This app never sends WhatsApp messages">
        Everything is prepared here and sent by a person in the official WhatsApp Business App. There is no connection to WhatsApp from this server.
      </Notice>

      <Section title="Customers" about="How numbers are read and who may be messaged" className="mb-10">
        <Card className="p-4 md:p-5">
          <ActionForm action={saveSection.bind(null, 'customers')} className="space-y-4">
            <CheckField label="Allow numbers from other countries" name="allowForeignNumbers" defaultChecked={s.allowForeignNumbers} hint="By default only Bangladeshi numbers are accepted. Ones already saved stay editable either way." />
            <TextField label="Word for someone with no name" name="nameFallback" defaultValue={s.nameFallback} hint="Used where a message says {name}." required />
            <TextField label="Words that mean stop" name="optOutKeywords" defaultValue={s.optOutKeywords.join(', ')} hint="When a customer writes one of these, the app suggests an opt-out. A person always confirms it." required />
            <SubmitButton busy="Saving…">Save customers settings</SubmitButton>
          </ActionForm>
        </Card>
      </Section>

      <Section title="Sending" about="Reminders, broadcast lists and chat links" className="mb-10">
        <Card className="p-4 md:p-5">
          <ActionForm action={saveSection.bind(null, 'sending')} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Follow up after (days)" name="followUpDays" type="number" min={1} max={60} defaultValue={s.followUpDays} required hint="For new one-by-one campaigns." />
              <TextField label="People per broadcast list" name="broadcastListSize" type="number" min={1} max={256} defaultValue={s.broadcastListSize} required hint="WhatsApp's Help Center says up to 256." />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Monthly broadcast limit" name="monthlyBroadcastLimit" type="number" min={1} max={10000} optional defaultValue={s.monthlyBroadcastLimit ?? ''} hint="What the phone shows under Settings > Broadcasts, if it shows one." />
              <CheckField label="Show an “Open chat” button" name="openChatLinks" defaultChecked={s.openChatLinks} hint="Opens wa.me with the text ready. A person still taps send." />
            </div>
            <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
              <TextField label="Seconds between auto-sends" name="autoSendDelaySeconds" type="number" min={10} max={600} defaultValue={s.autoSendDelaySeconds} required hint="One account sends this slowly, one message at a time." />
              <TextField label="Messages per account per day" name="autoSendDailyCap" type="number" min={1} max={1000} defaultValue={s.autoSendDailyCap} required hint="The account stops for the day when it gets here." />
              <div className="flex gap-4">
                <TextField label="Active Send Window Start (Hour 0-23)" name="activeSendWindowStart" type="number" min={0} max={23} defaultValue={s.activeSendWindowStart} required />
                <TextField label="Active Send Window End (Hour 0-24)" name="activeSendWindowEnd" type="number" min={0} max={24} defaultValue={s.activeSendWindowEnd} required />
              </div>
            </div>
            <SubmitButton busy="Saving…">Save sending settings</SubmitButton>
          </ActionForm>
        </Card>
      </Section>

      <Section title="Products" about="Freshness and the catalog sheet" className="mb-10">
        <Card className="p-4 md:p-5">
          <ActionForm action={saveSection.bind(null, 'products')} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Warn after (days)" name="staleProductDays" type="number" min={1} max={90} defaultValue={s.staleProductDays} required hint="How old the product list may get before the app says so." />
              <TextField label="Country of origin" name="catalogCountryOfOrigin" optional defaultValue={s.catalogCountryOfOrigin ?? ''} maxLength={2} placeholder="BD" hint="Two letters, for the catalog sheet." />
            </div>
            <SubmitButton busy="Saving…">Save product settings</SubmitButton>
          </ActionForm>
        </Card>
      </Section>

      <Section title="Privacy" about="How long things are kept. The clean-up job runs at 03:30." className="mb-10">
        <Card className="p-4 md:p-5">
          <ActionForm action={saveSection.bind(null, 'privacy')} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField label="Conversations (months)" name="keepConversationsMonths" type="number" min={1} max={120} optional defaultValue={s.keepConversationsMonths ?? ''} hint="Empty keeps them forever." />
              <TextField label="Message texts (months)" name="keepMessagesMonths" type="number" min={1} max={120} optional defaultValue={s.keepMessagesMonths ?? ''} hint="Sent messages and the send list." />
              <TextField label="Activity log (months)" name="keepAuditMonths" type="number" min={6} max={120} optional defaultValue={s.keepAuditMonths ?? ''} hint="At least 6 months." />
            </div>
            <p className="text-sm text-muted">Customers, their consent history and the opt-out list are never deleted by these settings. Opt-outs must outlive everything.</p>
            <SubmitButton busy="Saving…">Save privacy settings</SubmitButton>
          </ActionForm>
        </Card>
      </Section>

      <Section title="Product feed" about="Optional. CSV uploads work without it.">
        <Card className="p-4 md:p-5">
          <ActionForm action={saveFeedForm} className="space-y-4">
            <CheckField label="Check the feed automatically" name="feedEnabled" defaultChecked={s.feedEnabled} hint="Off by default. Uploads from the admin panel are the normal way." />
            <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
              <TextField label="Feed address" name="feedUrl" optional type="url" defaultValue={s.feedUrl ?? ''} placeholder="https://…" hint="Must start with https://" />
              <TextField label="Check every (hours)" name="feedEveryHours" type="number" min={1} max={168} defaultValue={s.feedEveryHours} required />
            </div>
            <TextField label="Feed token" name="token" optional type="password" autoComplete="off" placeholder="Leave empty to keep the stored one" hint="Stored encrypted. Send it only to this server." />
            <CheckField label="Remove the stored token" name="removeToken" />
            <SubmitButton busy="Saving…">Save feed settings</SubmitButton>
          </ActionForm>
        </Card>
      </Section>
    </div>
  );
}
