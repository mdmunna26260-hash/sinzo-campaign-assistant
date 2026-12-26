import type { Metadata } from 'next';
import { PageHeader } from '@/components/ui';
import { today } from '@/lib/dates';
import { audienceFor, listSegments } from '@/server/segments';
import { listActiveUsers } from '@/server/auth';
import { requireUser } from '@/server/guard';
import { listProducts, toPicked } from '@/server/products';
import { getSettings } from '@/server/settings';
import { listTemplates } from '@/server/templates';
import { autoSendOption } from '@/server/whatsapp/accounts';
import { Composer, type ComposerProps } from '../composer';

export const metadata: Metadata = { title: 'New campaign' };

export default async function NewCampaignPage() {
  const user = await requireUser('campaigns.manage');
  const [segments, templates, productPage, users, settings, auto] = await Promise.all([
    listSegments(), listTemplates(), listProducts({ listed: 'yes' }, 1), listActiveUsers(), getSettings(), autoSendOption(),
  ]);
  const products = productPage.products.map((product) => toPicked(product, settings.timezone));
  const firstSegment = segments[0];
  const initialAudience = firstSegment ? await audienceFor(firstSegment.id) : null;

  const props: ComposerProps = {
    id: null,
    initial: {
      name: '', segmentId: firstSegment?.id ?? '', templateId: null, mode: 'ONE_BY_ONE', messageBody: '', productIds: [], mediaUrls: [],
      plannedOn: today(settings.timezone), ownerId: user.id, followUpDays: settings.followUpDays, notes: '',
    },
    segments: segments.map(({ id, name }) => ({ id, name })),
    templates: templates.map((template) => ({ id: template.id, name: template.name, category: template.category, body: template.body })),
    products,
    users: users.map(({ id, name }) => ({ id, name })),
    initialAudience,
    auto,
    config: {
      nameFallback: settings.nameFallback, staleAfterDays: settings.staleProductDays,
      optOutKeywords: settings.optOutKeywords, listSize: settings.broadcastListSize,
    },
  };

  return (
    <div className="max-w-6xl">
      <PageHeader title="New campaign" back={{ href: '/campaigns', label: 'Campaigns' }}>
        Write the message, pick who gets it, then start it to make the send list. A draft sends nothing: one-by-one and broadcast
        campaigns are copied by hand, and auto-send starts only after you press Start.
      </PageHeader>
      <Composer {...props} />
    </div>
  );
}
