import type { Metadata } from 'next';
import { ButtonLink, Empty, PageHeader } from '@/components/ui';
import { describeRules } from '@/lib/segment-rules';
import { can } from '@/lib/permissions';
import { readRules } from '@/server/segments';
import { countSegment, listSegments } from '@/server/segments';
import { requireUser } from '@/server/guard';
import { SegmentList } from './list';

export const metadata: Metadata = { title: 'Segments' };

export default async function SegmentsPage() {
  const user = await requireUser();
  const segments = await listSegments();
  const counts = await Promise.all(segments.map((segment) => countSegment(readRules(segment))));
  const mayManage = can(user.role, 'segments.manage');
  const mayExport = can(user.role, 'contacts.export');

  return (
    <>
      <PageHeader title="Segments" actions={mayManage && <ButtonLink look="primary" href="/segments/new">New segment</ButtonLink>}>
        Who a campaign goes to. Only people who agreed are ever messaged or exported.
      </PageHeader>

      {segments.length === 0 ? (
        <Empty title="No segments yet" action={mayManage ? <ButtonLink look="primary" href="/segments/new">New segment</ButtonLink> : undefined}>
          A segment is a set of rules: tags, customer type, purchase date and consent. Campaigns pick one to build their send list.
        </Empty>
      ) : (
        <SegmentList
          mayManage={mayManage}
          mayExport={mayExport}
          rows={segments.map((segment, index) => ({
            id: segment.id,
            name: segment.name,
            description: segment.description,
            words: describeRules(readRules(segment)),
            eligible: counts[index]!.eligible,
            matched: counts[index]!.matched,
            noConsent: counts[index]!.noConsent,
            optedOut: counts[index]!.optedOut,
            inPhone: counts[index]!.inPhone,
          }))}
        />
      )}
    </>
  );
}
