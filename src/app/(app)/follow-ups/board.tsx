'use client';

import Link from 'next/link';
import { ActionButton } from '@/components/actions';
import { finishFollowUps, postponeFollowUp, undoFollowUp } from '@/app/(app)/contacts/actions';
import { Card, Empty, Section, cx, type BarPart, SplitBar, num } from '@/components/ui';
import { formatPhone } from '@/lib/phone-format';

export type FollowRow = {
  id: string;
  personId: string;
  personName: string | null;
  phone: string;
  due: string;
  late: boolean;
  note: string | null;
  automatic: boolean;
  campaign: { id: string; name: string; status: string } | null;
  by: string | null;
  closed: string | null;
};

export function FollowUpBoard({ overdue, dueToday, later, done, totals, atLimit, note }: {
  overdue: FollowRow[];
  dueToday: FollowRow[];
  later: FollowRow[];
  done: FollowRow[];
  totals: { overdue: number; today: number; later: number };
  /** A group only ever shows this many, so the page stays quick. */
  atLimit: boolean;
  note: string;
}) {
  const parts: BarPart[] = [
    { label: 'Overdue', value: totals.overdue, color: 'bg-danger' },
    { label: 'Today', value: totals.today, color: 'bg-brass' },
    { label: 'Later', value: totals.later, color: 'bg-line' },
  ];
  const total = totals.overdue + totals.today + totals.later;
  const sections = [
    { key: 'overdue', title: 'Overdue', rows: overdue, tone: 'text-danger' as const },
    { key: 'today', title: 'Due today', rows: dueToday, tone: '' as const },
    { key: 'later', title: 'Coming up', rows: later, tone: '' as const },
  ];

  return (
    <div className="space-y-10">
      {total > 0 && (
        <div className="max-w-xl">
          <SplitBar parts={parts} total={total} />
          <p className="mt-1.5 text-muted">{num(totals.overdue)} overdue, {num(totals.today)} today, {num(totals.later)} later</p>
        </div>
      )}

      {sections.map((section) => (
        <Section key={section.key} title={<span className={section.tone}>{section.title} ({section.rows.length})</span>}>
          {section.rows.length === 0 ? (
            <p className="text-muted">{section.key === 'overdue' ? 'Nothing overdue.' : section.key === 'today' ? 'Nothing due today.' : 'Nothing coming up.'}</p>
          ) : (
            <Card>
              <ul>
                {section.rows.map((row) => <Row key={row.id} row={row} />)}
              </ul>
              {atLimit && <p className="border-t border-line px-4 py-3 text-muted">Only the first {note} of each group are shown. Do a few and come back.</p>}
            </Card>
          )}
        </Section>
      ))}

      <Section title={`Done recently (${done.length})`}>
        {done.length === 0 ? (
          <Empty title="Nothing done yet">Follow-ups you finish appear here, so a slip can be undone.</Empty>
        ) : (
          <Card>
            <ul>
              {done.map((row) => (
                <li key={row.id} className="border-b border-line p-4 last:border-b-0">
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0">
                      <p className="font-medium">
                        <Link href={`/contacts/${row.personId}`} className="underline decoration-line underline-offset-4 hover:decoration-ink">{row.personName ?? formatPhone(row.phone)}</Link>
                        <span className="font-normal text-muted"> · {row.note ?? 'Follow-up'}</span>
                      </p>
                      <p className="mt-0.5 text-sm text-muted">Due {row.due} · finished {row.closed}</p>
                    </div>
                    <ActionButton action={() => undoFollowUp(row.id)} look="quiet">Undo</ActionButton>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </Section>
    </div>
  );
}

function Row({ row }: { row: FollowRow }) {
  return (
    <li className={cx('border-b border-line p-4 last:border-b-0', row.late && 'bg-danger-soft/40')}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <p className="font-medium">
            <Link href={`/contacts/${row.personId}`} className="underline decoration-line underline-offset-4 hover:decoration-ink">{row.personName ?? formatPhone(row.phone)}</Link>
            <span className="ml-2 font-normal text-muted tabular-nums">{formatPhone(row.phone)}</span>
          </p>
          <p className={cx('mt-0.5', row.late && 'text-danger')}>Due {row.due}{row.late ? ' — late' : ''}</p>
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
  );
}
