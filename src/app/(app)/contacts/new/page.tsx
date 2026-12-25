import type { Metadata } from 'next';
import { ContactFields } from '@/components/contact-fields';
import { ActionForm, SubmitButton } from '@/components/form';
import { Card, PageHeader } from '@/components/ui';
import { listTagsAndLabels } from '@/server/contacts';
import { requireUser } from '@/server/guard';
import { getToday } from '@/server/settings';
import { addContact } from '../actions';

export const metadata: Metadata = { title: 'Add a customer' };

export default async function NewContactPage() {
  await requireUser('contacts.edit');
  const [{ labels }, today] = await Promise.all([listTagsAndLabels(), getToday()]);
  return (
    <div className="max-w-xl">
      <PageHeader title="Add a customer" back={{ href: '/contacts', label: 'Customers' }}>They can get campaigns once you record that they agreed. You can do that on the next page.</PageHeader>
      <Card className="p-4 md:p-6">
        <ActionForm action={addContact}>
          <ContactFields labels={labels} today={today} />
          <SubmitButton className="mt-6" busy="Saving…">Add customer</SubmitButton>
        </ActionForm>
      </Card>
    </div>
  );
}
