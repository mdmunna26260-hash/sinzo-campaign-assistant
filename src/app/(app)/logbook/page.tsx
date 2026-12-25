import type { Metadata } from 'next';

import { FilterSelect, Filters, SearchBox } from '@/components/filters';
import { Empty, PageHeader, Pages } from '@/components/ui';
import { OUTCOME_NAMES, OUTCOME_VALUES } from '@/lib/labels';
import { can } from '@/lib/permissions';
import { listConversations } from '@/server/conversations';
import { listCampaigns } from '@/server/campaigns';
import { requireUser } from '@/server/guard';
import { getToday } from '@/server/settings';
import { oneOf, pageOf, param, withParams, type SearchParams } from '@/server/form';
import { ConversationList } from './list';
import { LogButton } from './log-button';

export const metadata: Metadata = { title: 'Logbook' };

export default async function LogbookPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const outcome = oneOf(param(sp.outcome), [...OUTCOME_VALUES]);
  const q = param(sp.q).slice(0, 100) || undefined;
  const page = pageOf(sp.page);
  const [found, campaigns, today] = await Promise.all([
    listConversations({ q, outcome }, page),
    listCampaigns({ status: 'open' }),
    getToday(),
  ]);
  const mayDelete = can(user.role, 'conversations.delete');
  const open = campaigns.filter((campaign) => campaign.status === 'ACTIVE' || campaign.status === 'PAUSED');

  return (
    <>
      <PageHeader
        title="Logbook"
        actions={<LogButton today={today} campaigns={open.map((campaign) => ({ id: campaign.id, name: campaign.name }))} />}
      >
        Written down by hand. Nothing is read from WhatsApp.
      </PageHeader>

      <Filters action="/logbook">
        <SearchBox value={q ?? ''} label="What was said, or a name" />
        <FilterSelect
          name="outcome"
          value={outcome ?? ''}
          label="Any outcome"
          options={OUTCOME_VALUES.map((value) => ({ value, label: OUTCOME_NAMES[value] }))}
        />
      </Filters>

      {found.total === 0 ? (
        <Empty title={q || outcome ? 'Nothing matches' : 'Nothing logged yet'}>
          {q || outcome ? 'Try other words or clear the filters.' : 'After a conversation in WhatsApp, write down what happened. It links to the customer and the campaign.'}
        </Empty>
      ) : (
        <>
          <ConversationList
            key={`${q}-${outcome}-${page}`}
            rows={found.conversations.map((talk) => ({
              id: talk.id, on: talk.happenedOn.toISOString().slice(0, 10), summary: talk.summary, outcome: talk.outcome,
              person: talk.contact, campaign: talk.campaign, by: talk.loggedBy?.name ?? null,
            }))}
            mayDelete={mayDelete}
          />
          <Pages
            page={page} pages={found.pages} total={found.total} noun="conversations"
            hrefFor={(to) => withParams('/logbook', { q, outcome, page: to > 1 ? to : undefined })}
          />
        </>
      )}
    </>
  );
}
