import type { Metadata } from 'next';
import { ButtonLink, Empty, PageHeader, Pills } from '@/components/ui';
import { formatDay } from '@/lib/dates';
import { can } from '@/lib/permissions';
import { isLate, listCampaigns } from '@/server/campaigns';
import { requireUser } from '@/server/guard';
import { getToday } from '@/server/settings';
import { oneOf, param, type SearchParams } from '@/server/form';
import { CampaignTable } from './campaign-table';

export const metadata: Metadata = { title: 'Campaigns' };

export default async function CampaignsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const params = await searchParams;
  const status = oneOf(param(params.status), ['open', 'done', 'all'], 'open');
  const [campaigns, now] = await Promise.all([listCampaigns({ status }), getToday()]);
  const mayManage = can(user.role, 'campaigns.manage');

  return (
    <>
      <PageHeader title="Campaigns" actions={mayManage && <ButtonLink look="primary" href="/campaigns/new">New campaign</ButtonLink>}>
        <Pills
          label="Which campaigns"
          className="-mb-1"
          items={[
            { href: '/campaigns', label: 'Open', active: status === 'open' },
            { href: '/campaigns?status=done', label: 'Done', active: status === 'done' },
            { href: '/campaigns?status=all', label: 'All', active: status === 'all' },
          ]}
        />
      </PageHeader>

      {campaigns.length === 0 ? (
        <Empty
          title={status === 'done' ? 'Nothing finished yet' : status === 'all' ? 'No campaigns yet' : 'No open campaigns'}
          action={mayManage && status !== 'done' ? <ButtonLink look="primary" href="/campaigns/new">New campaign</ButtonLink> : undefined}
        >
          {status === 'done'
            ? 'Campaigns you finish or cancel land here, with their numbers.'
            : 'A campaign gives you a list of people and one finished message each. Nothing is sent from this app.'}
        </Empty>
      ) : (
        <CampaignTable
          key={status}
          mayManage={mayManage}
          rows={campaigns.map((campaign) => ({
            id: campaign.id,
            name: campaign.name,
            status: campaign.status,
            mode: campaign.mode,
            plannedOn: formatDay(campaign.plannedOn),
            late: isLate(campaign, now, campaign.progress.notSent),
            segment: campaign.segment?.name ?? null,
            owner: campaign.owner?.name ?? null,
            progress: campaign.progress,
          }))}
        />
      )}
    </>
  );
}
