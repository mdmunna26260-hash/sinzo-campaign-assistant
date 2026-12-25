'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { ConversationOutcome, TaskStatus } from '@/generated/prisma/client';
import { TaskBadge } from '@/components/campaign-bits';
import { ActionButton, DialogButton } from '@/components/actions';
import { CopyButton } from '@/components/copy';
import { ContactFields } from '@/components/contact-fields';
import { LiftForm, OptOutForm, RecordYesForm, RemoveYesForm } from '@/components/consent-forms';
import { ActionForm, AreaField, SelectField, SubmitButton, TextField } from '@/components/form';
import { ConsentBadge, NotInPhone } from '@/components/people';
import { Badge, Bubble, buttonClass, Card, cx, Empty, PageHeader, Section, type BadgeTone } from '@/components/ui';
import { OUTCOME_NAMES, OUTCOME_VALUES, TOPIC_NAMES } from '@/lib/labels';
import { formatPhone } from '@/lib/phone-format';
import { addFollowUp, finishFollowUps, logAboutContact, postponeFollowUp, removeContacts, removeConversation, saveContact } from '../actions';

type Person = {
  id: string; name: string | null; phone: string; tags: string[]; label: string | null; notes: string | null;
  lastPurchaseDay: string | null; lastPurchase: string; inPhone: boolean; saved: string; created: string;
};
type Consent = { status: 'OPTED_IN' | 'UNKNOWN' | 'OPTED_OUT'; source: string | null; date: string | null; evidence: string | null; by: string | null };
type HistoryRow = { id: string; status: Consent['status']; source: string | null; on: string; evidence: string | null; via: string; by: string | null };
type FollowRow = { id: string; due: string; late: boolean; note: string | null; automatic: boolean; campaign: { id: string; name: string } | null; by: string | null };
type TaskRow = { id: string; status: TaskStatus; sent: string | null; failure: string | null; orderRef: string | null; order: string | null; text: string; campaign: { id: string; name: string } };
type TalkRow = { id: string; on: string; summary: string; outcome: ConversationOutcome; campaign: { id: string; name: string } | null; by: string | null };
type QuickReply = { id: string; shortcut: string; topic: keyof typeof TOPIC_NAMES; body: string };

export type CustomerViewProps = {
  person: Person;
  consent: Consent;
  history: HistoryRow[];
  optOut: { id: string; reason: string; keyword: string | null; note: string | null; on: string } | null;
  followUps: FollowRow[];
  tasks: TaskRow[];
  talks: TalkRow[];
  campaigns: { id: string; name: string }[];
  quickReplies: QuickReply[];
  labels: string[];
  today: string;
  openChatLinks: boolean;
  can: { changePhone: boolean; delete: boolean; record: boolean; lift: boolean; deleteTalk: boolean };
};

const outcomeTone = (outcome: ConversationOutcome): BadgeTone =>
  outcome === 'ORDERED' ? 'ok' : outcome === 'OPTED_OUT' ? 'danger' : outcome === 'COMPLAINT' ? 'warn' : outcome === 'INTERESTED' ? 'brass' : 'plain';

/** The official address that opens a chat with the text ready to send. */
const waLink = (phone: string, text: string) => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

export function CustomerView({ person, consent, history, optOut, followUps, tasks, talks, campaigns, quickReplies, labels, today, openChatLinks, can }: CustomerViewProps) {
  const selection = { ids: [person.id] };
  const [outcome, setOutcome] = useState<string>('ANSWERED');

  return (
    <>
      <PageHeader
        title={person.name ?? formatPhone(person.phone)}
        back={{ href: '/contacts', label: 'Customers' }}
        actions={
          <>
            {can.delete && (
              <ActionButton
                look="danger"
                action={() => removeContacts(selection, '/contacts')}
                confirm={{
                  title: 'Delete this customer?',
                  body: 'Their details, consent history, conversations and unsent messages are deleted for good. An opted-out number stays on the opt-out list, so nobody messages it by accident later.',
                  button: 'Delete',
                }}
              >
                Delete
              </ActionButton>
            )}
            <DialogButton
              title="Edit details"
              content={(close) => (
                <ActionForm action={saveContact.bind(null, person.id)} onDone={close} className="space-y-4">
                  <ContactFields
                    values={{
                      name: person.name, phone: person.phone, tags: person.tags, segmentLabel: person.label, lastPurchaseOn: person.lastPurchaseDay,
                      notes: person.notes, inPhone: person.inPhone, savedOurNumber: person.saved === 'Yes' ? 'YES' : person.saved === 'No' ? 'NO' : 'UNKNOWN',
                    }}
                    labels={labels}
                    today={today}
                    lockPhone={!can.changePhone}
                  />
                  <SubmitButton className="w-full" busy="Saving…">Save</SubmitButton>
                </ActionForm>
              )}
            >
              Edit
            </DialogButton>
          </>
        }
      >
        <span className="tabular-nums">{formatPhone(person.phone)}</span> · Added {person.created}
      </PageHeader>

      {/* Consent decides everything else, so it comes first. */}
      <Section title="Consent" about="Whether this person may get messages" className="mb-10">
        <Card className="p-4 md:p-5">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
            <div className="min-w-0">
              <ConsentBadge status={consent.status} />
              {consent.status === 'OPTED_IN' && (
                <p className="mt-2">
                  Agreed on {consent.date}{consent.source ? ` through ${consent.source}` : ''}
                  {consent.by ? ` · recorded by ${consent.by}` : ''}
                </p>
              )}
              {consent.status === 'UNKNOWN' && (
                <p className="mt-2 text-muted">No record that this person agreed to get messages, so they stay out of campaigns.</p>
              )}
              {consent.status === 'OPTED_OUT' && <p className="mt-2 text-muted">No messages go to this person. See the opt-out list below.</p>}
              {consent.evidence && <p className="mt-1 text-sm text-muted">Proof: {consent.evidence}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {can.record && consent.status !== 'OPTED_IN' && (
                <DialogButton look="primary" title="Record a yes" content={(close) => <RecordYesForm selection={selection} people={1} today={today} onDone={close} />}>
                  Record a yes
                </DialogButton>
              )}
              {can.record && consent.status === 'OPTED_IN' && (
                <DialogButton title="Remove the yes" content={(close) => <RemoveYesForm contactId={person.id} onDone={close} />}>Remove yes</DialogButton>
              )}
              {!optOut && (
                <DialogButton look="danger" title="Stop messages" content={(close) => <OptOutForm selection={selection} people={1} today={today} onDone={close} />}>
                  Opt out
                </DialogButton>
              )}
            </div>
          </div>

          {optOut && (
            <div className="mt-4 rounded-control border border-danger/25 bg-danger-soft p-3.5">
              <p className="font-semibold text-danger">On the opt-out list since {optOut.on}</p>
              <p className="mt-1">{optOut.reason}{optOut.keyword ? ` — they wrote “${optOut.keyword}”` : ''}</p>
              {optOut.note && <p className="text-muted">{optOut.note}</p>}
              <p className="mt-2 text-sm text-muted">Unsent messages are stopped. Also take them out of your phone&apos;s contacts and broadcast lists.</p>
              {can.lift && (
                <DialogButton className="mt-3" title="Take off the opt-out list" content={(close) => <LiftForm suppressionId={optOut.id} onDone={close} />}>
                  Take off the list
                </DialogButton>
              )}
            </div>
          )}

          {history.length > 0 && (
            <details className="mt-4 border-t border-line pt-3">
              <summary className="font-medium">Consent history ({history.length})</summary>
              <ol className="mt-3 space-y-3">
                {history.map((event) => (
                  <li key={event.id} className="border-l-2 border-line pl-3">
                    <p className="flex flex-wrap items-center gap-2">
                      <ConsentBadge status={event.status} />
                      <span className="text-muted">{event.on}</span>
                    </p>
                    <p className="mt-0.5">{event.source ?? 'No source recorded'} · {event.via}{event.by ? ` · ${event.by}` : ''}</p>
                    {event.evidence && <p className="text-sm text-muted">{event.evidence}</p>}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </Card>
      </Section>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-10">
          <Section title="Follow-ups" about="Reminders for this customer" actions={
            <DialogButton title="Add a follow-up" content={(close) => (
              <ActionForm action={addFollowUp.bind(null, person.id)} onDone={close} className="space-y-4">
                <TextField label="Due" name="dueOn" type="date" defaultValue={today} min={today} required />
                <AreaField label="What to do" name="note" optional rows={2} maxLength={300} placeholder="Tell her when the white jeans are back" />
                <SubmitButton className="w-full" busy="Saving…">Add follow-up</SubmitButton>
              </ActionForm>
            )}>Add</DialogButton>
          }>
            <Card>
              {followUps.length === 0 ? (
                <p className="p-4 text-muted">Nothing waiting for this customer.</p>
              ) : (
                <ul>
                  {followUps.map((row) => (
                    <li key={row.id} className="border-b border-line p-4 last:border-b-0">
                      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                        <div className="min-w-0">
                          <p className={cx('font-medium', row.late && 'text-danger')}>Due {row.due}{row.late ? ' — late' : ''}</p>
                          {row.note && <p className="mt-0.5 break-words">{row.note}</p>}
                          <p className="mt-1 text-sm text-muted">
                            {row.automatic ? 'From a campaign' : 'Added by hand'}
                            {row.campaign && <> · <Link href={`/campaigns/${row.campaign.id}`} className="underline decoration-line underline-offset-4 hover:decoration-ink">{row.campaign.name}</Link></>}
                            {row.by ? ` · ${row.by}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <ActionButton action={() => finishFollowUps([row.id])} look="quiet">Done</ActionButton>
                          <ActionButton action={() => postponeFollowUp(row.id, 1)} look="quiet">Tomorrow</ActionButton>
                          <ActionButton action={() => postponeFollowUp(row.id, 3)} look="quiet">In 3 days</ActionButton>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </Section>

          <Section title="Messages" about="Prepared for this person">
            {tasks.length === 0 ? (
              <Empty title="Nothing prepared yet" action={<Link href="/campaigns/new" className={buttonClass('primary')}>New campaign</Link>}>
                A campaign writes one message per customer. Nothing is sent from here.
              </Empty>
            ) : (
              <Card>
                <ul>
                  {tasks.map((task) => (
                    <li key={task.id} className="border-b border-line p-4 last:border-b-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Link href={`/campaigns/${task.campaign.id}`} className="font-medium underline decoration-line underline-offset-4 hover:decoration-ink">{task.campaign.name}</Link>
                        <TaskBadge status={task.status} />
                      </div>
                      <p className="mt-1 text-sm text-muted">{task.sent ? `Sent ${task.sent}` : 'Not sent yet'}</p>
                      {task.order && <p className="mt-1 text-sm">Order {task.orderRef ? `${task.orderRef} · ` : ''}{task.order}</p>}
                      {task.failure && <p className="mt-1 text-sm text-danger">{task.failure}</p>}
                      <Bubble className="mt-2.5">{task.text}</Bubble>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <CopyButton text={task.text} look="quiet" label="Copy this message">Copy</CopyButton>
                        {openChatLinks && (
                          <a className={buttonClass('quiet')} href={waLink(person.phone, task.text)} target="_blank" rel="noopener noreferrer">
                            Open chat
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </Section>

          <Section title="Conversations" about="Written down by hand. Nothing is read from WhatsApp.">
            <Card className="mb-4 p-4 md:p-5">
              <h3 className="mb-3 font-semibold">Log a conversation</h3>
              <ActionForm action={logAboutContact.bind(null, person.id)} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField label="When" name="happenedOn" type="date" defaultValue={today} max={today} required />
                  <SelectField label="What happened" name="outcome" value={outcome} onChange={(event) => setOutcome(event.target.value)}>
                    {OUTCOME_VALUES.map((value) => <option key={value} value={value}>{OUTCOME_NAMES[value]}</option>)}
                  </SelectField>
                </div>
                <AreaField
                  label="What was said and agreed" name="summary" rows={3} maxLength={2000} required
                  hint="A short summary. The message itself stays in WhatsApp."
                />
                {campaigns.length > 0 && (
                  <SelectField label="About this campaign" name="campaignId" optional defaultValue="">
                    <option value="">Not about a campaign</option>
                    {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
                  </SelectField>
                )}
                {outcome === 'ORDERED' && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField label="Order number" name="orderRef" optional maxLength={60} />
                    <TextField label="Amount" name="orderAmount" optional inputMode="decimal" placeholder="1400" />
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField label="Follow up on" name="followUpOn" optional type="date" min={today} />
                  <TextField label="Follow-up note" name="followUpNote" optional maxLength={300} />
                </div>
                <SubmitButton busy="Saving…">Log it</SubmitButton>
              </ActionForm>
            </Card>

            {talks.length === 0 ? (
              <p className="text-muted">Nothing logged yet.</p>
            ) : (
              <Card>
                <ul>
                  {talks.map((talk) => (
                    <li key={talk.id} className="border-b border-line p-4 last:border-b-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex flex-wrap items-center gap-2">
                          <Badge tone={outcomeTone(talk.outcome)}>{OUTCOME_NAMES[talk.outcome]}</Badge>
                          <span className="text-muted">{talk.on}</span>
                        </span>
                        {talk.campaign && <Link href={`/campaigns/${talk.campaign.id}`} className="text-muted underline decoration-line underline-offset-4 hover:decoration-ink">{talk.campaign.name}</Link>}
                      </div>
                      <p className="mt-2 break-words whitespace-pre-wrap">{talk.summary}</p>
                      <div className="mt-2 flex items-center justify-between gap-3">
                        <span className="text-sm text-muted">{talk.by ? `Logged by ${talk.by}` : ''}</span>
                        {can.deleteTalk && (
                          <ActionButton
                            look="quiet"
                            action={() => removeConversation(talk.id)}
                            confirm={{ title: 'Delete this conversation?', body: 'The note is removed for good.', button: 'Delete' }}
                          >
                            Delete
                          </ActionButton>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </Section>
        </div>

        <div className="min-w-0 space-y-10">
          <Section title="About">
            <Card className="p-4">
              <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                <Field label="Name">{person.name ?? <span className="text-muted">No name</span>}</Field>
                <Field label="WhatsApp number"><span className="tabular-nums">{formatPhone(person.phone)}</span></Field>
                <Field label="Tags">
                  {person.tags.length === 0 ? <span className="text-muted">None</span> : (
                    <span className="flex flex-wrap gap-1.5">{person.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</span>
                  )}
                </Field>
                <Field label="Customer type">{person.label ?? <span className="text-muted">None</span>}</Field>
                <Field label="Last purchase">{person.lastPurchase || <span className="text-muted">Not recorded</span>}</Field>
                <Field label="Added">{person.created}</Field>
                <Field label="In our phone's contacts">
                  {person.inPhone ? 'Yes' : <span className="flex flex-wrap items-center gap-2">No <NotInPhone /></span>}
                </Field>
                <Field label="Saved our number">{person.saved}</Field>
              </dl>
              {person.notes && (
                <div className="mt-4 border-t border-line pt-3">
                  <p className="font-medium">Notes</p>
                  <p className="mt-1 break-words whitespace-pre-wrap">{person.notes}</p>
                </div>
              )}
            </Card>
          </Section>

          {quickReplies.length > 0 && (
            <Section title="Quick replies" about="For answering in WhatsApp">
              <Card>
                <ul>
                  {quickReplies.map((reply) => (
                    <li key={reply.id} className="border-b border-line p-4 last:border-b-0">
                      <div className="flex items-center justify-between gap-2">
                        <code className="font-medium">{reply.shortcut}</code>
                        <Badge>{TOPIC_NAMES[reply.topic]}</Badge>
                      </div>
                      <p className="mt-1.5 break-words whitespace-pre-wrap text-muted">{reply.body}</p>
                      <CopyButton text={reply.body} look="quiet" className="mt-2" label={`Copy ${reply.shortcut}`}>Copy</CopyButton>
                    </li>
                  ))}
                </ul>
              </Card>
            </Section>
          )}
        </div>
      </div>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}
