import type { Metadata } from 'next';
import Link from 'next/link';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { formatMoment } from '@/lib/dates';
import { count } from '@/lib/text';
import { requireUser } from '@/server/guard';
import { getSettings } from '@/server/settings';
import { listReminders } from '@/server/reminders';
import { MarkAll } from './mark-all';

export const metadata: Metadata = { title: 'Reminders' };

export default async function RemindersPage() {
  const user = await requireUser();
  const [rows, settings] = await Promise.all([listReminders(user.id), getSettings()]);
  const unread = rows.filter((row) => !row.readAt).length;

  return (
    <>
      <PageHeader
        title="Reminders"
        actions={unread > 0 && <MarkAll />}
      >
        {unread > 0 ? count(unread, 'new reminder') : 'Nothing new'}
      </PageHeader>

      {rows.length === 0 ? (
        <Empty title="No reminders">
          The app reminds you about follow-ups and late campaigns every morning, and when the worker starts.
        </Empty>
      ) : (
        <Card>
          <ul>
            {rows.map((row) => (
              <li key={row.id} className={row.readAt ? 'border-b border-line px-4 py-3 last:border-b-0' : 'border-b border-line bg-brass-soft/40 px-4 py-3 last:border-b-0'}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium break-words">
                      {row.href ? <Link href={row.href} className="underline decoration-line underline-offset-4 hover:decoration-ink">{row.title}</Link> : row.title}
                    </p>
                    {row.body && <p className="mt-0.5 text-muted">{row.body}</p>}
                    <p className="mt-1 text-sm text-muted">{formatMoment(row.createdAt, settings.timezone)}</p>
                  </div>
                  {!row.readAt && <Badge tone="brass">New</Badge>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
