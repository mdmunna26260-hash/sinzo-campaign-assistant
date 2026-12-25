import { ChevronRight, CircleCheck, Circle } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CampaignBadge, ProgressLine } from '@/components/campaign-bits';
import { ButtonLink, Card, cx, Empty, num, PageHeader, Section, SplitBar, Stat, type BarPart } from '@/components/ui';
import { dateToDay, formatDay, relativeDay } from '@/lib/dates';
import { formatPrice } from '@/lib/money';
import { can } from '@/lib/permissions';
import { count } from '@/lib/text';
import { getDashboard, RECENT_DAYS } from '@/server/dashboard';
import { db } from '@/server/db';
import { requireUser } from '@/server/guard';

export default async function TodayPage() {
  const user = await requireUser();
  const [data, segments] = await Promise.all([getDashboard(), db.segment.count()]);
  const leads = can(user.role, 'campaigns.manage');
  const { contacts, saved, inPhone, sends, orders, followUps, products } = data;

  const steps = [
    { done: contacts.total > 0, label: 'Import your customers', href: '/contacts/import' },
    { done: contacts.agreed > 0, label: 'Record who agreed to get messages', href: '/contacts?consent=unknown' },
    { done: products.active > 0, label: 'Upload your products', href: '/products' },
    { done: segments > 0, label: 'Make a segment', href: '/segments/new' },
    { done: data.campaigns.active + data.campaigns.drafts + data.campaigns.paused > 0 || data.sends.completed > 0, label: 'Prepare a campaign', href: '/campaigns/new' },
  ];
  const isNew = leads && (contacts.total === 0 || contacts.agreed === 0 || segments === 0);

  const todo: { key: string; text: ReactNode; note?: string; href: string; urgent?: boolean }[] = [
    ...(followUps.overdue ? [{ key: 'overdue', text: `${count(followUps.overdue, 'follow-up')} overdue`, href: '/follow-ups', urgent: true }] : []),
    ...(followUps.dueToday ? [{ key: 'due', text: `${count(followUps.dueToday, 'follow-up')} for today`, href: '/follow-ups' }] : []),
    ...data.dueToday.map((campaign) => ({ key: campaign.id, text: `${campaign.name} is planned for today`, note: campaign.status === 'DRAFT' ? 'Still a draft' : undefined, href: `/campaigns/${campaign.id}` })),
    ...data.late.map((campaign) => ({
      key: campaign.id, urgent: true, href: `/campaigns/${campaign.id}`,
      text: `${campaign.name} was planned for ${relativeDay(dateToDay(campaign.plannedOn), data.now)}`,
      note: campaign.status === 'DRAFT' ? 'Still a draft' : `${count(campaign.unsent, 'message')} not sent yet`,
    })),
    ...(products.isStale && leads ? [{ key: 'products', text: `Your product list is ${count(products.days!, 'day')} old`, note: 'Prices and stock may have changed', href: '/products' }] : []),
  ];

  const consentParts: BarPart[] = [
    { label: 'Agreed', value: contacts.agreed, color: 'bg-ok' },
    { label: 'Not recorded', value: contacts.unknown, color: 'bg-edge/50' },
    { label: 'Opted out', value: contacts.optedOut, color: 'bg-danger' },
  ];

  return (
    <>
      <PageHeader title="Today" actions={leads && !isNew && <ButtonLink look="primary" href="/campaigns/new">New campaign</ButtonLink>}>{formatDay(data.now)}</PageHeader>

      {isNew && (
        <Section title="Set up in five steps" className="mb-10">
          <Card>
            <ol>
              {steps.map((step) => (
                <li key={step.href} className="border-b border-line last:border-b-0">
                  <Link href={step.href} className="flex min-h-13 items-center gap-3 px-4 py-3 hover:bg-paper">
                    {step.done ? <CircleCheck size={22} className="text-ok" aria-label="Done" /> : <Circle size={22} className="text-edge" aria-label="To do" />}
                    <span className={cx('flex-1', step.done && 'text-muted line-through')}>{step.label}</span>
                    <ChevronRight size={18} className="text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ol>
          </Card>
        </Section>
      )}

      <div className="grid gap-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-10">
          {(todo.length > 0 || !isNew) && (
            <Section title="To do">
              {todo.length === 0 ? <p className="text-muted">Nothing is waiting for you.</p> : (
                <Card>
                  <ul>
                    {todo.map((item) => (
                      <li key={item.key} className="border-b border-line last:border-b-0">
                        <Link href={item.href} className="flex min-h-13 items-center gap-3 px-4 py-3 hover:bg-paper">
                          <span className="min-w-0 flex-1">
                            <span className={cx('block font-medium break-words', item.urgent && 'text-danger')}>{item.text}</span>
                            {item.note && <span className="block text-muted">{item.note}</span>}
                          </span>
                          <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </Section>
          )}

          <Section title="Open campaigns" actions={data.open.length > 0 && <Link href="/campaigns" className="text-muted underline decoration-line underline-offset-4 hover:text-ink">All campaigns</Link>}>
            {data.open.length === 0 ? (
              <Empty title="No open campaigns" action={leads && <ButtonLink href="/campaigns/new">New campaign</ButtonLink>}>A campaign gives you a list of people and a finished message for each of them.</Empty>
            ) : (
              <Card>
                <ul>
                  {data.open.map((campaign) => (
                    <li key={campaign.id} className="border-b border-line last:border-b-0">
                      <Link href={`/campaigns/${campaign.id}`} className="block px-4 py-4 hover:bg-paper">
                        <span className="mb-2 flex items-start justify-between gap-3">
                          <span className="min-w-0 font-medium break-words">{campaign.name}</span>
                          <CampaignBadge status={campaign.status} />
                        </span>
                        {campaign.status === 'DRAFT' ? <span className="text-muted">Planned for {formatDay(campaign.plannedOn)}</span> : <ProgressLine progress={campaign.progress} />}
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </Section>
        </div>

        <div className="min-w-0 space-y-10">
          <Section title="Customers">
            <Card className="p-4">
              <p className="mb-3 font-serif text-3xl leading-none">{num(contacts.total)}</p>
              <SplitBar parts={consentParts} total={contacts.total} />
              <ul className="mt-3 space-y-1">
                <Legend color="bg-ok" label="Agreed to messages" value={contacts.agreed} href="/contacts?consent=agreed" />
                <Legend color="bg-edge/50" label="Consent not recorded" value={contacts.unknown} href="/contacts?consent=unknown" />
                <Legend color="bg-danger" label="Opted out" value={contacts.optedOut} href="/contacts?consent=opted_out" />
              </ul>
              {contacts.agreed > 0 && (
                <div className="mt-4 border-t border-line pt-4">
                  <p className="mb-1 font-medium">Of those who agreed</p>
                  <ul className="space-y-1">
                    <Legend label="Saved in your phone" value={inPhone.yes} />
                    <Legend label="Not saved in your phone" value={inPhone.no} href="/contacts?consent=agreed&saved=no" />
                    <Legend label="Saved your number" value={saved.YES} />
                    <Legend label="Have not saved your number" value={saved.NO} />
                    <Legend label="Not known if they saved it" value={saved.UNKNOWN} />
                  </ul>
                </div>
              )}
            </Card>
          </Section>

          <Section title="Results">
            <Card className="p-4">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-6">
                <Stat label="Sent" value={num(sends.completed)} note={`of ${num(sends.planned)} planned in running campaigns`} />
                <Stat label="Running" value={num(data.campaigns.active)} note={data.campaigns.paused > 0 ? `campaigns, ${data.campaigns.paused} more paused` : data.campaigns.active === 1 ? 'campaign' : 'campaigns'} />
                <Stat label="Answered" value={num(data.replies)} note={`customers, last ${RECENT_DAYS} days`} />
                <Stat label="Orders" value={num(orders.count)} note={`${orders.amount ? `${formatPrice(orders.amount)}, ` : ''}last ${RECENT_DAYS} days`} />
              </dl>
              <p className="mt-5 border-t border-line pt-3 text-sm text-muted">Counted from what you mark and write down here. WhatsApp reports nothing back to this app.</p>
            </Card>
          </Section>
        </div>
      </div>
    </>
  );
}

function Legend({ color, label, value, href }: { color?: string; label: string; value: number; href?: string }) {
  const body = (
    <>
      {color && <span className={cx('size-2.5 shrink-0 rounded-full', color)} aria-hidden />}
      <span className={cx('flex-1', href && 'underline decoration-line underline-offset-4 group-hover:decoration-ink')}>{label}</span>
      <span className="tabular-nums">{num(value)}</span>
    </>
  );
  return <li>{href ? <Link href={href} className="group flex items-center gap-2.5 py-0.5">{body}</Link> : <span className="flex items-center gap-2.5 py-0.5">{body}</span>}</li>;
}
