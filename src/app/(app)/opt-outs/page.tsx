import type { Metadata } from 'next';
import { ButtonLink, DownloadLink, Empty, PageHeader, Pages } from '@/components/ui';
import { count } from '@/lib/text';
import { formatDay } from '@/lib/dates';
import { can } from '@/lib/permissions';
import { listOptOuts } from '@/server/consent';
import { requireUser } from '@/server/guard';
import { getToday } from '@/server/settings';
import { pageOf, withParams, type SearchParams } from '@/server/form';
import { AddOptOutButton, OptOutList } from './list';

export const metadata: Metadata = { title: 'Opt-out list' };

export default async function OptOutsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const page = pageOf((await searchParams).page);
  const [{ total, pages, entries }, today] = await Promise.all([listOptOuts(page), getToday()]);
  const mayExport = can(user.role, 'contacts.export');
  const mayImport = can(user.role, 'optouts.import');
  const mayLift = can(user.role, 'optouts.lift');

  return (
    <>
      <PageHeader
        title="Opt-out list"
        actions={
          <>
            <AddOptOutButton today={today} />
            {mayImport && <ButtonLink href="/opt-outs/import">Import a file</ButtonLink>}
            {mayExport && total > 0 && <DownloadLink href="/download/opt-outs">Export {count(total, 'number')}</DownloadLink>}
          </>
        }
      >
        {total === 0 ? 'Nobody has asked to stop' : `${count(total, 'number')} that must never be messaged`}
      </PageHeader>

      {total === 0 ? (
        <Empty title="Nobody has asked to stop">
          When someone says STOP or asks you to, add them here. Unsent messages stop at once, and no later import can bring them back.
        </Empty>
      ) : (
        <>
          <OptOutList
            key={page}
            rows={entries.map((entry) => ({
              id: entry.id, phone: entry.phone, date: formatDay(entry.optedOutOn), reason: entry.reason, keyword: entry.keyword,
              note: entry.note, via: entry.via, contact: entry.contact,
            }))}
            mayLift={mayLift}
          />
          <Pages page={page} pages={pages} total={total} noun="numbers" hrefFor={(to) => withParams('/opt-outs', to > 1 ? { page: to } : {})} />
        </>
      )}
    </>
  );
}
