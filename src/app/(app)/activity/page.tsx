import type { Metadata } from 'next';
import { PageHeader, Pages, Table, Td, Th, Badge } from '@/components/ui';
import { formatMoment } from '@/lib/dates';
import { requireUser } from '@/server/guard';
import { getSettings } from '@/server/settings';
import { listAudit } from '@/server/audit';
import { pageOf, withParams, type SearchParams } from '@/server/form';

export const metadata: Metadata = { title: 'Activity' };

export default async function ActivityPage({ searchParams }: { searchParams: SearchParams }) {
  await requireUser('activity.view');
  const page = pageOf((await searchParams).page);
  const [found, settings] = await Promise.all([listAudit(page), getSettings()]);
  const tz = settings.timezone;

  return (
    <>
      <PageHeader title="Activity">Who changed what. Numbers are shown masked, and message texts are never here.</PageHeader>
      {found.total === 0 ? (
        <p className="text-muted">Nothing has happened yet.</p>
      ) : (
        <>
          <Table label="Activity log" className="min-w-[44rem]">
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Who</Th>
                <Th>What</Th>
                <Th className="max-lg:hidden">Details</Th>
              </tr>
            </thead>
            <tbody>
              {found.rows.map((row) => (
                <tr key={row.id}>
                  <Td className="whitespace-nowrap text-muted">{formatMoment(row.at, tz)}</Td>
                  <Td className="whitespace-nowrap">{row.userLabel}</Td>
                  <Td className="w-full">
                    <span className="block break-words">{row.summary}</span>
                    <span className="mt-1 block md:hidden"><Badge>{row.action}</Badge></span>
                  </Td>
                  <Td className="max-lg:hidden">
                    <Badge>{row.action}</Badge>
                    {row.meta !== null && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-sm text-muted">More</summary>
                        <pre className="mt-1 max-w-80 overflow-x-auto rounded-control bg-sunk p-2 text-xs break-all whitespace-pre-wrap">{JSON.stringify(row.meta, null, 1)}</pre>
                      </details>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pages page={page} pages={found.pages} total={found.total} noun="entries" hrefFor={(to) => withParams('/activity', to > 1 ? { page: to } : {})} />
        </>
      )}
    </>
  );
}
