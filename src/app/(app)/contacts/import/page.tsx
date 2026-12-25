import type { Metadata } from 'next';
import { PageHeader } from '@/components/ui';
import { ImportWizard } from '@/components/import/wizard';
import { requireUser } from '@/server/guard';

export const metadata: Metadata = { title: 'Import customers' };

export default async function ImportContactsPage() {
  await requireUser('contacts.import');
  return (
    <div className="max-w-6xl">
      <PageHeader title="Import customers" back={{ href: '/contacts', label: 'Customers' }}>
        CSV or Excel from your shop, a form or Google Contacts. You see exactly what will happen before anything is saved.
      </PageHeader>
      <ImportWizard
        kind="CONTACTS"
        backHref="/contacts"
        lead="A past order or a saved number is not consent. Only record a yes where the person clearly agreed to get messages."
      />
    </div>
  );
}
