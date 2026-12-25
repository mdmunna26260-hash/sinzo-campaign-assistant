import type { Metadata } from 'next';
import Link from 'next/link';
import { CampaignBadge } from '@/components/campaign-bits';
import { Card, PageHeader, Section, cx, num } from '@/components/ui';
import { count } from '@/lib/text';
import { dateToDay, formatDay, formatMoment } from '@/lib/dates';
import { listFollowUps } from '@/server/follow-ups';
import { requireUser } from '@/server/guard';
import { getSettings } from '@/server/settings';
import { FollowUpBoard, type FollowRow } from './board';

export const metadata: Metadata = { title: 'Follow-ups' };

export default async function FollowUpsPage() {
  await requireUser();
  const [board, settings] = await Promise.all([listFollowUps(), getSettings()]);
  const today = board.now;
  const tz = settings.timezone;
  const shape = (rows: typeof board.overdue, done = false): FollowRow[] =>
    rows.map((row) => ({
      id: row.id, personId: row.contact.id, personName: row.contact.name, phone: row.contact.phone,
      due: formatDay(row.dueOn), late: !done && dateToDay(row.dueOn) < today, note: row.note, automatic: row.isAutomatic,
      campaign: row.campaign, by: row.assignedTo?.name ?? null,
      closed: done ? formatMoment(row.closedAt, tz) : null,
    }));

  const totals = count(board.totals.overdue + board.totals.today, 'due now');
  return (
    <>
      <PageHeader title="Follow-ups">{board.totals.overdue + board.totals.today > 0 ? `${totals} · ${count(board.totals.later, 'reminder')} later` : count(board.totals.later, 'reminder', 'reminders')} waiting</PageHeader>

      {board.lateCampaigns.length > 0 && (
        <Section title="Campaigns that are late" about="Past their planned day with messages still unsent" className="mb-10">
          <Card>
            <ul>
              {board.lateCampaigns.map((campaign) => (
                <li key={campaign.id} className="border-b border-line p-4 last:border-b-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/campaigns/${campaign.id}`} className="font-medium underline decoration-line underline-offset-4 hover:decoration-ink">{campaign.name}</Link>
                    <CampaignBadge status={campaign.status} />
                  </div>
                  <p className={cx('mt-1 text-muted', campaign.status === 'DRAFT' && 'text-danger')}>
                    Planned for {formatDay(campaign.plannedOn)}{campaign.status === 'DRAFT' ? ' and never started' : ''} · {count(campaign.unsent, 'message')} not sent
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        </Section>
      )}

      <FollowUpBoard
        overdue={shape(board.overdue)}
        dueToday={shape(board.dueToday)}
        later={shape(board.later)}
        done={shape(board.done, true)}
        totals={board.totals}
        atLimit={[board.overdue, board.dueToday, board.later].some((group) => group.length >= board.limit)}
        note={num(board.limit)}
      />
    </>
  );
}
