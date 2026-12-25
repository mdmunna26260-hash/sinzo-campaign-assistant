import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { dateToDay, formatDay, formatMoment } from '@/lib/dates';
import { formatPrice } from '@/lib/money';
import { OPT_OUT_REASONS, SAVED_NAMES, VIA_NAMES } from '@/lib/labels';
import { can } from '@/lib/permissions';
import { campaignsOf } from '@/server/conversations';
import { getContact, listTagsAndLabels } from '@/server/contacts';
import { requireUser } from '@/server/guard';
import { getSettings, getToday } from '@/server/settings';
import { listQuickReplies } from '@/server/templates';
import { CustomerView } from './customer';

export const metadata: Metadata = { title: 'Customer' };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const [person, settings, campaigns, quickReplies, labels, today] = await Promise.all([
    getContact(id), getSettings(), campaignsOf(id), listQuickReplies(), listTagsAndLabels(), getToday(),
  ]);
  if (!person) notFound();
  const tz = settings.timezone;
  const latest = person.consentEvents[0];

  return (
    <CustomerView
      person={{
        id: person.id, name: person.name, phone: person.phone, tags: person.tags, label: person.segmentLabel, notes: person.notes,
        lastPurchaseDay: person.lastPurchaseOn ? dateToDay(person.lastPurchaseOn) : null,
        lastPurchase: formatDay(person.lastPurchaseOn), inPhone: person.inPhone, saved: SAVED_NAMES[person.savedOurNumber],
        created: formatDay(person.createdAt),
      }}
      consent={{
        status: person.consentStatus, source: person.consentSource, date: formatDay(person.consentDate),
        evidence: latest && latest.status === person.consentStatus ? latest.evidence : null,
        by: latest && latest.status === person.consentStatus ? latest.recordedBy?.name ?? null : null,
      }}
      history={person.consentEvents.slice(0, 20).map((event) => ({
        id: event.id, status: event.status, source: event.source, on: formatDay(event.occurredOn), evidence: event.evidence,
        via: VIA_NAMES[event.via], by: event.recordedBy?.name ?? null,
      }))}
      optOut={person.optOut && {
        id: person.optOut.id, reason: OPT_OUT_REASONS[person.optOut.reason], keyword: person.optOut.keyword,
        note: person.optOut.note, on: formatDay(person.optOut.optedOutOn),
      }}
      followUps={person.followUps.map((row) => ({
        id: row.id, due: formatDay(row.dueOn), late: dateToDay(row.dueOn) < today, note: row.note, automatic: row.isAutomatic,
        campaign: row.campaign, by: row.assignedTo?.name ?? null,
      }))}
      tasks={person.tasks.map((task) => ({
        id: task.id, status: task.status, sent: formatMoment(task.sentAt, tz), failure: task.failureNote,
        orderRef: task.orderRef, order: task.orderAmount ? formatPrice(task.orderAmount.toString()) : null,
        text: task.messageText, campaign: task.campaign,
      }))}
      talks={person.conversations.map((talk) => ({
        id: talk.id, on: formatDay(talk.happenedOn), summary: talk.summary, outcome: talk.outcome,
        campaign: talk.campaign, by: talk.loggedBy?.name ?? null,
      }))}
      campaigns={campaigns.map(({ id: campaignId, name }) => ({ id: campaignId, name }))}
      quickReplies={quickReplies.map((reply) => ({ id: reply.id, shortcut: reply.shortcut, topic: reply.topic, body: reply.body }))}
      labels={labels.labels}
      today={today}
      openChatLinks={settings.openChatLinks}
      can={{
        changePhone: can(user.role, 'consent.record'), delete: can(user.role, 'contacts.delete'), record: can(user.role, 'consent.record'),
        lift: can(user.role, 'optouts.lift'), deleteTalk: can(user.role, 'conversations.delete'),
      }}
    />
  );
}
