import type { Metadata } from 'next';
import { PageHeader } from '@/components/ui';
import { ImportWizard } from '@/components/import/wizard';
import { requireUser } from '@/server/guard';

export const metadata: Metadata = { title: 'Import opt-outs' };

export default async function ImportOptOutsPage() {
  await requireUser('optouts.import');
  return (
    <div className="max-w-6xl">
      <PageHeader title="Import opt-outs" back={{ href: '/opt-outs', label: 'Opt-out list' }}>
        A list of numbers that must never be messaged. Every readable number in the file joins the list.
      </PageHeader>
      <ImportWizard
        kind="OPT_OUTS"
        backHref="/opt-outs"
        lead="For exports from WhatsApp or notes of people who asked to stop. The date they asked is recorded when your file has one."
      />
    </div>
  );
}
