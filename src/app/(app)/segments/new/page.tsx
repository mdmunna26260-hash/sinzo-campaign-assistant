import type { Metadata } from 'next';
import { PageHeader } from '@/components/ui';
import { EMPTY_RULES } from '@/lib/segment-rules';
import { listTagsAndLabels } from '@/server/contacts';
import { countSegment } from '@/server/segments';
import { requireUser } from '@/server/guard';
import { SegmentBuilder } from '../builder';

export const metadata: Metadata = { title: 'New segment' };

const EMPTY_FIELDS = {
  name: '', description: '', tagsAny: '', tagsAll: '', tagsNone: '', labels: '',
  consent: 'agreed', purchaseKind: 'any', purchaseDays: '', inPhone: 'any', savedOurNumber: 'any',
  addedWithinDays: '', quietDays: '',
};

export default async function NewSegmentPage() {
  await requireUser('segments.manage');
  const [hints, counts] = await Promise.all([listTagsAndLabels(), countSegment(EMPTY_RULES)]);
  return (
    <div className="max-w-6xl">
      <PageHeader title="New segment" back={{ href: '/segments', label: 'Segments' }}>
        Rules decide who a campaign goes to. The count updates as you type.
      </PageHeader>
      <SegmentBuilder id={null} initial={EMPTY_FIELDS} initialCounts={counts} tagHints={hints.tags} labelHints={hints.labels} />
    </div>
  );
}
