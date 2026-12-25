import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Badge, Card, PageHeader, Section, Stat, Notice, SplitBar, type BarPart, cx } from '@/components/ui';
import { formatDay, formatMoment } from '@/lib/dates';
import { formatPrice } from '@/lib/money';
import { can } from '@/lib/permissions';
import { count } from '@/lib/text';
import { checkCampaign, findOutdatedProducts, getCampaign, isLate, type Progress } from '@/server/campaigns';
import { getCampaignReport } from '@/server/dashboard';
import { requireUser } from '@/server/guard';
import { autoSendStatus } from '@/server/whatsapp/send';
import { getSettings, getToday } from '@/server/settings';
import { listTasks, nextTasks, STATUS_NAMES } from '@/server/tasks';
import { oneOf, pageOf, param, type SearchParams } from '@/server/form';
import { DetailActions } from './detail-actions';
import { BroadcastDesk, OneByOneDesk } from './send-desk';
import { TaskTable } from './task-table';
import { RewriteButton } from './detail-actions';

export const metadata: Metadata = { title: 'Campaign' };

const TASK_VALUES = ['NOT_SENT', 'SENT', 'DELIVERED', 'REPLIED', 'ORDERED', 'FAILED', 'OPTED_OUT'] as const;

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const campaign = await getCampaign(id);
  if (!campaign) notFound();

  const status = oneOf(param(sp.status), TASK_VALUES);
  const filter = { status, q: param(sp.q).slice(0, 100) || undefined, listId: param(sp.list) || undefined };
  const page = pageOf(sp.page);
  const mayManage = can(user.role, 'campaigns.manage');
  const mayUpdate = can(user.role, 'tasks.update');

  const [checks, changes, tasks, report, settings, now, upcoming, auto] = await Promise.all([
    checkCampaign(campaign),
    findOutdatedProducts(id),
    listTasks(id, filter, page),
    getCampaignReport(id),
    getSettings(),
    getToday(),
    campaign.status === 'ACTIVE' && campaign.mode === 'ONE_BY_ONE' ? nextTasks(user, id, 5) : Promise.resolve([]),
    campaign.mode === 'AUTO' ? autoSendStatus(id) : Promise.resolve(null),
  ]);

  const progress: Progress = report.progress;
  const late = isLate(campaign, now, progress.notSent);
  const errors = checks.filter((check) => check.level === 'error');
  const warnings = checks.filter((check) => check.level === 'warning');
  const started = campaign.status !== 'DRAFT';

  const consentParts: BarPart[] = [
    { label: 'Sent', value: progress.sent + progress.delivered + progress.replied + progress.ordered, color: 'bg-ink' },
    { label: 'Not sent', value: progress.notSent, color: 'bg-line' },
    { label: 'Failed', value: progress.failed, color: 'bg-danger' },
    { label: 'Opted out', value: progress.optedOut, color: 'bg-danger/45' },
  ];

  return (
    <>
      <PageHeader
        title={campaign.name}
        back={{ href: '/campaigns', label: 'Campaigns' }}
        actions={<DetailActions id={campaign.id} status={campaign.status} mode={campaign.mode} unsent={progress.notSent} />}
      >
        <span className="flex flex-wrap items-center gap-1.5">
          <Badgeish>{campaign.status === 'DRAFT' ? 'Draft' : campaign.status === 'ACTIVE' ? 'Running' : campaign.status === 'PAUSED' ? 'Paused' : campaign.status === 'COMPLETED' ? 'Finished' : 'Cancelled'}</Badgeish>
          <Badgeish>{campaign.mode === 'BROADCAST' ? 'Broadcast lists' : campaign.mode === 'AUTO' ? 'Auto-send' : 'One by one'}</Badgeish>
          {campaign.segment && <Badgeish>{campaign.segment.name}</Badgeish>}
          {campaign.owner && <span>In charge: {campaign.owner.name}</span>}
          <span>Planned for {formatDay(campaign.plannedOn)}</span>
          {late && <span className="text-danger">Late</span>}
        </span>
      </PageHeader>

      {errors.map((check) => <Notice key={check.id} tone="error" title="Cannot start like this" className="mb-4">{check.text}</Notice>)}
      {warnings.map((check) => <Notice key={check.id} tone="warn" className="mb-4">{check.text}</Notice>)}
      {changes.length > 0 && (
        <Notice tone="warn" title="Product details changed after the list was made" className="mb-4">
          <span className="block">{changes.map((change) => `${change.name}: ${change.changes.join(', ')}`).join(' · ')}</span>
          <span className="mt-1 block text-sm">Sent messages stay as they were. Unsent ones can be rewritten.</span>
          {mayManage && started && campaign.status !== 'COMPLETED' && campaign.status !== 'CANCELLED' && (
            <span className="mt-2 block"><RewriteButton id={campaign.id} /></span>
          )}
        </Notice>
      )}

      <div className="grid gap-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-10">
          <Section title="Progress">
            {progress.total === 0 ? (
              <Card className="p-4 text-muted">No send list yet. Press Start to write one message per person.</Card>
            ) : (
              <Card className="p-4">
                <SplitBar parts={consentParts} total={progress.total} />
                <p className="mt-1.5 text-muted">
                  {count(progress.sent + progress.delivered + progress.replied + progress.ordered, 'person', 'people')} sent of{' '}
                  {count(progress.total - progress.optedOut, 'person', 'people')} planned
                  {progress.optedOut > 0 && `, ${progress.optedOut} opted out`}
                </p>
                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5 border-t border-line pt-4 sm:grid-cols-3">
                  <Stat label="Sent" value={progress.sent + progress.delivered} note="recorded" />
                  <Stat label="Replied" value={progress.replied} />
                  <Stat label="Ordered" value={progress.ordered} note={report.orders.amount ? formatPrice(report.orders.amount) : undefined} />
                  <Stat label="Failed" value={progress.failed} />
                  <Stat label="Opted out" value={progress.optedOut} />
                  <Stat label="Follow-ups" value={report.openFollowUps} note={report.overdueFollowUps ? `${report.overdueFollowUps} late` : undefined} />
                </dl>
              </Card>
            )}
          </Section>

          <Section
            title={campaign.mode === 'BROADCAST' ? 'Broadcast lists' : campaign.mode === 'AUTO' ? 'Auto-send' : 'Send desk'}
            about={campaign.mode === 'BROADCAST' ? undefined : campaign.mode === 'AUTO' ? 'Sent from the linked account, slowly' : 'Copy, send in WhatsApp, record it here'}
          >
            {!started ? (
              <Card className="p-4 text-muted">Nothing here until the send list is made.</Card>
            ) : campaign.mode === 'AUTO' && auto ? (
              <Card className="space-y-4 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{auto.account?.label ?? 'No account linked'}</span>
                  {auto.account && (
                    <Badge tone={auto.account.status === 'LINKED' ? 'ok' : auto.account.status === 'WAITING' ? 'warn' : 'danger'}>
                      {auto.account.status === 'LINKED' ? 'Connected' : auto.account.status === 'WAITING' ? 'Waiting for the scan' : 'Offline'}
                    </Badge>
                  )}
                  {campaign.status === 'PAUSED' && <Badge tone="warn">Paused</Badge>}
                  {campaign.status === 'COMPLETED' && <Badge tone="plain">Finished</Badge>}
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line pt-3 sm:grid-cols-3">
                  <Stat label="Waiting" value={auto.waiting} />
                  <Stat label="Sent today" value={auto.sentToday} note={`cap ${auto.dailyCap}`} />
                  <Stat label="Last send" value={auto.lastSentAt ? formatMoment(auto.lastSentAt, settings.timezone) : '—'} />
                </dl>
                <p className="border-t border-line pt-3 text-sm text-muted">
                  One message every {count(auto.delaySeconds, 'second')}, and never more than {count(auto.dailyCap, 'message')} a day from this
                  account. Only people with a recorded yes are picked, and anyone who opts out is dropped before their message goes.
                  {auto.account?.status !== 'LINKED' && ' Nothing is sent until the account is connected again — open WhatsApp accounts to reconnect it.'}
                </p>
              </Card>
            ) : campaign.mode === 'BROADCAST' ? (
              <BroadcastDesk
                lists={report.lists.map((list) => ({ id: list.id, number: list.number, name: list.name, sentAt: list.sentAt ? formatDay(list.sentAt) : null, people: list.people, waiting: list.waiting, notInPhone: list.notInPhone }))}
                campaignId={campaign.id}
                worksheet
              />
            ) : (
              <OneByOneDesk
                campaignId={campaign.id}
                tasks={upcoming.flatMap((task) => (task.contact ? [{ id: task.id, messageText: task.messageText, contact: task.contact }] : []))}
                openChatLinks={settings.openChatLinks}
                paused={campaign.status === 'PAUSED'}
              />
            )}
          </Section>

          <Section title="Send list" about={`${count(tasks.total, 'message')} in this campaign`}>
            <TaskTable
              campaignId={campaign.id}
              rows={tasks.tasks.map((task) => ({
                id: task.id, status: task.status, sentAt: task.sentAt, failureNote: task.failureNote,
                orderRef: task.orderRef, orderAmount: task.orderAmount ? formatPrice(task.orderAmount.toString()) : null,
                messageText: task.messageText, contact: task.contact, listName: task.list?.name ?? null,
              }))}
              total={tasks.total}
              pages={tasks.pages}
              page={page}
              filter={filter}
              statusOptions={TASK_VALUES.map((value) => ({ value, label: STATUS_NAMES[value] }))}
              listOptions={campaign.lists.map((list) => ({ value: list.id, label: list.name }))}
              hasLists={campaign.lists.length > 0}
              mayUpdate={mayUpdate && started}
              tz={settings.timezone}
            />
          </Section>
        </div>

        <div className="min-w-0 space-y-10">
          <Section title="Report" actions={mayManage && started && (
            <a href={`/download/campaigns/${campaign.id}/report`} className="text-muted underline decoration-line underline-offset-4 hover:text-ink">Download CSV</a>
          )}>
            <Card className="p-4">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
                <Stat label="Orders recorded" value={report.orders.count} note={report.orders.amount ? formatPrice(report.orders.amount) : 'by hand'} />
                <Stat label="Follow-ups open" value={report.openFollowUps} note={report.overdueFollowUps ? `${report.overdueFollowUps} late` : undefined} />
                <Stat label="Answered" value={progress.replied + progress.ordered} />
                <Stat label="Never sent" value={progress.notSent} />
              </dl>
              <p className="mt-4 border-t border-line pt-3 text-sm text-muted">
                {campaign.mode === 'AUTO'
                  ? 'Sent, delivered and failed come from the linked account, which reports each message back. Replies and orders are still recorded by hand.'
                  : 'Counted from what people mark and log here. WhatsApp reports nothing back to this app.'}
              </p>
            </Card>
          </Section>

          <Section title={`Follow-ups (${report.followUps.length})`}>
            {report.followUps.length === 0 ? (
              <p className="text-muted">None open for this campaign.</p>
            ) : (
              <Card>
                <ul>
                  {report.followUps.slice(0, 10).map((row) => (
                    <li key={row.id} className="border-b border-line p-4 last:border-b-0">
                      <p className="font-medium">
                        <Link href={`/contacts/${row.contact.id}`} className="underline decoration-line underline-offset-4 hover:decoration-ink">
                          {row.contact.name ?? row.contact.phone}
                        </Link>
                      </p>
                      <p className={cx('mt-0.5', formatDay(row.dueOn) < now && 'text-danger')}>Due {formatDay(row.dueOn)}</p>
                      {row.note && <p className="mt-0.5 break-words text-muted">{row.note}</p>}
                    </li>
                  ))}
                </ul>
                {report.followUps.length > 10 && (
                  <p className="border-t border-line px-4 py-3 text-muted">And {count(report.followUps.length - 10, 'more')} — see the follow-ups page.</p>
                )}
              </Card>
            )}
          </Section>

          <Section title="About">
            <Card className="p-4">
              <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                <div><dt className="text-sm text-muted">Segment</dt><dd className="mt-0.5">{campaign.segment?.name ?? '—'}</dd></div>
                <div><dt className="text-sm text-muted">In charge</dt><dd className="mt-0.5">{campaign.owner?.name ?? '—'}</dd></div>
                <div><dt className="text-sm text-muted">Planned</dt><dd className="mt-0.5">{formatDay(campaign.plannedOn)}</dd></div>
                <div><dt className="text-sm text-muted">Follow up after</dt><dd className="mt-0.5">{campaign.followUpDays ? count(campaign.followUpDays, 'day') : 'No automatic follow-ups'}</dd></div>
                <div><dt className="text-sm text-muted">Started</dt><dd className="mt-0.5">{campaign.startedAt ? formatMoment(campaign.startedAt, settings.timezone) : '—'}</dd></div>
                <div><dt className="text-sm text-muted">Created</dt><dd className="mt-0.5">{formatMoment(campaign.createdAt, settings.timezone)}</dd></div>
              </dl>
              {campaign.products.length > 0 && (
                <div className="mt-4 border-t border-line pt-3">
                  <p className="font-medium">Products in the message</p>
                  <ul className="mt-1 space-y-1">
                    {campaign.products.map((row) => (
                      <li key={row.productId} className="flex flex-wrap items-center gap-2">
                        <Link href={`/products`} className="underline decoration-line underline-offset-4 hover:decoration-ink">{row.product.messageName ?? row.product.name}</Link>
                        {row.product.availability === 'OUT_OF_STOCK' && <span className="text-warn text-sm">Sold out now</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {campaign.notes && (
                <div className="mt-4 border-t border-line pt-3">
                  <p className="font-medium">Notes</p>
                  <p className="mt-1 break-words whitespace-pre-wrap">{campaign.notes}</p>
                </div>
              )}
            </Card>
          </Section>
        </div>
      </div>
    </>
  );
}

function Badgeish({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center rounded-control bg-sunk px-2 py-0.5 text-sm leading-snug font-medium">{children}</span>;
}
