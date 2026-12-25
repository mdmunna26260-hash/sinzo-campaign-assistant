import type { Metadata } from 'next';
import { FilterSelect, Filters, SearchBox } from '@/components/filters';
import { ButtonLink, DownloadLink, Empty, PageHeader, Pages } from '@/components/ui';
import { can } from '@/lib/permissions';
import { count } from '@/lib/text';
import { listContacts, listTagsAndLabels, readContactFilter } from '@/server/contacts';
import { db } from '@/server/db';
import { pageOf, withParams, type SearchParams } from '@/server/form';
import { requireUser } from '@/server/guard';
import { getToday } from '@/server/settings';
import { ContactTable } from './contact-table';

export const metadata: Metadata = { title: 'Customers' };

export default async function ContactsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const params = await searchParams;
  const filter = readContactFilter(params);
  const page = pageOf(params.page);
  const [{ total, contacts, pages }, { tags, labels }, all, today] = await Promise.all([listContacts(filter, page), listTagsAndLabels(), db.contact.count(), getToday()]);
  const allowed = { import: can(user.role, 'contacts.import'), export: can(user.role, 'contacts.export'), consent: can(user.role, 'consent.record'), delete: can(user.role, 'contacts.delete') };
  const href = (to: number) => withParams('/contacts', { ...filter, page: to > 1 ? to : undefined });

  return (
    <>
      <PageHeader
        title="Customers"
        actions={
          <>
            {allowed.export && total > 0 && <DownloadLink href={withParams('/download/contacts', filter)}>Export {total === all ? 'all' : total.toLocaleString('en-US')}</DownloadLink>}
            <ButtonLink href="/contacts/new">Add one</ButtonLink>
            {allowed.import && <ButtonLink look="primary" href="/contacts/import">Import a list</ButtonLink>}
          </>
        }
      >
        {all > 0 && (total === all ? count(all, 'customer') : `${total.toLocaleString('en-US')} of ${count(all, 'customer')}`)}
      </PageHeader>

      {all === 0 ? (
        <Empty title="No customers yet" action={allowed.import ? <ButtonLink look="primary" href="/contacts/import">Import a list</ButtonLink> : undefined}>
          Import a CSV or Excel file with names and WhatsApp numbers. You see what will happen before anything is saved.
        </Empty>
      ) : (
        <>
          <Filters action="/contacts">
            <SearchBox value={filter.q ?? ''} label="Name, number, tag or note" />
            <FilterSelect name="consent" value={filter.consent ?? ''} label="Any consent" options={[{ value: 'agreed', label: 'Agreed' }, { value: 'unknown', label: 'Consent not recorded' }, { value: 'opted_out', label: 'Opted out' }]} />
            {tags.length > 0 && <FilterSelect name="tag" value={filter.tag ?? ''} label="Any tag" options={tags.map((tag) => ({ value: tag, label: tag }))} />}
            {labels.length > 0 && <FilterSelect name="label" value={filter.label ?? ''} label="Any customer type" options={labels.map((label) => ({ value: label, label }))} />}
            <FilterSelect name="saved" value={filter.saved ?? ''} label="In phone or not" options={[{ value: 'yes', label: 'Saved in our phone' }, { value: 'no', label: 'Not saved in our phone' }]} />
          </Filters>
          {contacts.length === 0 ? (
            <Empty title="Nobody matches" action={<ButtonLink href="/contacts">Clear the filters</ButtonLink>} />
          ) : (
            <ContactTable
              key={JSON.stringify([filter, page])}
              rows={contacts.map((contact) => ({
                id: contact.id, name: contact.name, phone: contact.phone, tags: contact.tags, label: contact.segmentLabel, consent: contact.consentStatus, inPhone: contact.inPhone,
                lastPurchase: contact.lastPurchaseOn?.toISOString().slice(0, 10) ?? null,
              }))}
              total={total} filter={filter} tags={tags} today={today} allowed={allowed}
            />
          )}
          <Pages page={page} pages={pages} total={total} noun="customers" hrefFor={href} />
        </>
      )}
    </>
  );
}
