import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { PageHeader } from '@/components/ui';
import { dateToDay } from '@/lib/dates';
import { audienceFor, listSegments } from '@/server/segments';
import { listActiveUsers } from '@/server/auth';
import { getCampaign } from '@/server/campaigns';
import { requireUser } from '@/server/guard';
import { listProducts, toPicked } from '@/server/products';
import { getSettings } from '@/server/settings';
import { listTemplates } from '@/server/templates';
import { autoSendOption } from '@/server/whatsapp/accounts';
import { Composer, type ComposerProps } from '../../composer';

export const metadata: Metadata = { title: 'Edit campaign' };

export default async function EditCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser('campaigns.manage');
  const { id } = await params;
  const campaign = await getCampaign(id);
  if (!campaign) notFound();
  // Once the send list exists the texts are frozen; duplicate to change them.
  if (campaign.status !== 'DRAFT') redirect(`/campaigns/${id}`);

  const [segments, templates, productPage, users, settings, auto] = await Promise.all([
    listSegments(), listTemplates(), listProducts({ listed: 'yes' }, 1), listActiveUsers(), getSettings(), autoSendOption(),
  ]);
  const products = productPage.products.map((product) => toPicked(product, settings.timezone));
  const initialAudience = campaign.segmentId ? await audienceFor(campaign.segmentId) : null;

  const props: ComposerProps = {
    id: campaign.id,
    initial: {
      name: campaign.name, segmentId: campaign.segmentId ?? '', templateId: campaign.templateId, mode: campaign.mode,
      messageBody: campaign.messageBody, messageBodyB: campaign.messageBodyB, productIds: campaign.products.map((row) => row.productId), mediaUrls: campaign.mediaUrls,
      plannedOn: dateToDay(campaign.plannedOn), ownerId: campaign.ownerId ?? user.id,
      followUpDays: campaign.followUpDays, notes: campaign.notes ?? '',
    },
    segments: segments.map(({ id: segmentId, name }) => ({ id: segmentId, name })),
    templates: templates.map((template) => ({ id: template.id, name: template.name, category: template.category, body: template.body })),
    products,
    users: users.map(({ id: userId, name }) => ({ id: userId, name })),
    initialAudience,
    auto,
    config: {
      nameFallback: settings.nameFallback, staleAfterDays: settings.staleProductDays,
      optOutKeywords: settings.optOutKeywords, listSize: settings.broadcastListSize,
    },
  };

  return (
    <div className="max-w-6xl">
      <PageHeader title="Edit campaign" back={{ href: `/campaigns/${campaign.id}`, label: campaign.name }}>
        Only drafts can be edited. Once the send list is made, duplicate the campaign to change the texts.
      </PageHeader>
      <Composer {...props} />
    </div>
  );
}
