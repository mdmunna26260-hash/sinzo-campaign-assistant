import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/ui';
import { describeRules } from '@/lib/segment-rules';
import { listTagsAndLabels } from '@/server/contacts';
import { countSegment, readRules } from '@/server/segments';
import { db } from '@/server/db';
import { requireUser } from '@/server/guard';
import { SegmentBuilder } from '../../builder';

export const metadata: Metadata = { title: 'Edit segment' };

export default async function EditSegmentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser('segments.manage');
  const { id } = await params;
  const segment = await db.segment.findUnique({ where: { id } });
  if (!segment) notFound();
  const rules = readRules(segment);
  const [hints, counts] = await Promise.all([listTagsAndLabels(), countSegment(rules)]);

  const day = (value: number | null) => (value === null ? '' : String(value));
  const fields = {
    name: segment.name, description: segment.description ?? '',
    tagsAny: rules.tagsAny.join(', '), tagsAll: rules.tagsAll.join(', '), tagsNone: rules.tagsNone.join(', '),
    labels: rules.labels.join(', '), consent: rules.consent,
    purchaseKind: rules.purchase.kind, purchaseDays: rules.purchase.kind === 'within' || rules.purchase.kind === 'not_within' ? String(rules.purchase.days) : '',
    inPhone: rules.inPhone, savedOurNumber: rules.savedOurNumber,
    addedWithinDays: day(rules.addedWithinDays), quietDays: day(rules.quietDays),
  };

  return (
    <div className="max-w-6xl">
      <PageHeader title="Edit segment" back={{ href: '/segments', label: 'Segments' }}>
        {describeRules(rules).join(' · ')}
      </PageHeader>
      <SegmentBuilder id={segment.id} initial={fields} initialCounts={counts} tagHints={hints.tags} labelHints={hints.labels} />
    </div>
  );
}
