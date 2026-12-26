import type { Metadata } from 'next';
import { DialogButton } from '@/components/actions';
import { ProductForm } from './product-form';
import { FilterSelect, Filters, SearchBox } from '@/components/filters';
import { ButtonLink, DownloadLink, Empty, Notice, PageHeader, Pages } from '@/components/ui';
import { count } from '@/lib/text';
import { catalogProblems } from '@/lib/catalog';
import { daysBetween, formatDay, today } from '@/lib/dates';
import { can } from '@/lib/permissions';
import { catalogProducts } from '@/server/exports';
import { requireUser } from '@/server/guard';
import { listProducts, productFreshness, type ProductFilter } from '@/server/products';
import { getSettings } from '@/server/settings';
import { oneOf, param, pageOf, withParams, type SearchParams } from '@/server/form';
import { ProductTable } from './table';
import { SyncForm } from './sync-form';

export const metadata: Metadata = { title: 'Products' };

export default async function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const filter: ProductFilter = {
    q: param(sp.q).slice(0, 100) || undefined,
    stock: oneOf(param(sp.stock), ['in', 'out', 'preorder', 'unknown']),
    category: param(sp.category) || undefined,
    listed: oneOf(param(sp.listed), ['yes', 'no']),
  };
  const page = pageOf(sp.page);
  const [found, freshness, settings, catalog] = await Promise.all([
    listProducts(filter, page),
    productFreshness(),
    getSettings(),
    catalogProducts(),
  ]);
  const mayManage = can(user.role, 'products.manage');
  const problems = catalogProblems(catalog);
  const failedRun = freshness.lastRun && freshness.lastRun.status === 'FAILED' ? freshness.lastRun : null;

  return (
    <>
      <PageHeader
        title="Products"
        actions={
          <>
            {settings.feedEnabled && mayManage && <SyncButton />}
            {mayManage && <DownloadLink href="/download/catalog">Catalog sheet</DownloadLink>}
            {mayManage && <ButtonLink look="primary" href="/products/import">Import CSV</ButtonLink>}
            {mayManage && <DialogButton title="New Product" content={(close) => <ProductForm onDone={close} />}>New Product</DialogButton>}
          </>
        }
      >
        {freshness.active > 0
          ? `${count(freshness.active, 'product')}${freshness.lastUpdated ? ` · updated ${formatDay(freshness.lastUpdated)}` : ''}`
          : 'Nothing here yet'}
      </PageHeader>

      {freshness.active === 0 ? (
        <Empty title="No products yet" action={mayManage ? <ButtonLink look="primary" href="/products/import">Import CSV</ButtonLink> : undefined}>
          Export products from the Sinzo admin panel as CSV and upload them here. Whenever they change, upload the file again.
        </Empty>
      ) : (
        <>
          {failedRun && (
            <Notice tone="error" title="The last product update failed" className="mb-4">
              {failedRun.message || 'See the activity log for the details.'}
            </Notice>
          )}
          {freshness.isStale && (
            <Notice tone="warn" title={`Your product list is ${count(freshness.days!, 'day')} old`} className="mb-4">
              Prices and stock may have changed. Upload a fresh export from the admin panel.
            </Notice>
          )}
          {problems.length > 0 && (
            <Notice tone="warn" title={`${count(problems.length, 'product')} look incomplete for the catalog sheet`} className="mb-4">
              <span className="block">{problems.slice(0, 4).map((problem) => `${problem.name}: ${problem.problems.join(', ')}`).join(' · ')}</span>
              {problems.length > 4 && <span className="mt-1 block">and {count(problems.length - 4, 'more')}</span>}
              <span className="mt-1 block text-sm">Images must be JPEG or PNG, at least 500×500 and under 8 MB. This app stores the link but cannot check the image itself.</span>
            </Notice>
          )}

          <Filters action="/products">
            <SearchBox value={filter.q ?? ''} label="Name, SKU or category" />
            <FilterSelect name="stock" value={filter.stock ?? ''} label="Any stock" options={[
              { value: 'in', label: 'In stock' }, { value: 'out', label: 'Sold out' },
              { value: 'preorder', label: 'Pre-order' }, { value: 'unknown', label: 'Stock unknown' },
            ]} />
            {found.categories.length > 0 && (
              <FilterSelect name="category" value={filter.category ?? ''} label="Any category" options={found.categories.map((category) => ({ value: category, label: category }))} />
            )}
            <FilterSelect name="listed" value={filter.listed ?? ''} label="Listed or hidden" options={[{ value: 'yes', label: 'Listed' }, { value: 'no', label: 'Hidden' }]} />
          </Filters>

          {found.products.length === 0 ? (
            <Empty title="Nobody matches" action={<ButtonLink href="/products">Clear the filters</ButtonLink>} />
          ) : (
            <ProductTable
              key={JSON.stringify([filter, page])}
              rows={found.products.map((product) => ({
                id: product.id,
                name: product.name,
                messageName: product.messageName,
                sku: product.sku,
                price: product.price?.toFixed(2) ?? null,
                compareAt: product.compareAtPrice?.toFixed(2) ?? null,
                currency: product.currency,
                availability: product.availability,
                category: product.category,
                description: product.description,
                imageUrl: product.imageUrl,
                productUrl: product.productUrl,
                updated: formatDay(product.lastSyncedAt),
                stale: daysBetween(today(settings.timezone, product.lastSyncedAt), today(settings.timezone)) > freshness.staleAfterDays,
                problems: problems.find((problem) => problem.productId === product.id)?.problems ?? [],
                isDemo: product.source === 'MOCK',
              }))}
              mayManage={mayManage}
              staleAfterDays={freshness.staleAfterDays}
            />
          )}
          <Pages page={page} pages={found.pages} total={found.total} noun="products" hrefFor={(to) => withParams('/products', { ...filter, page: to > 1 ? to : undefined })} />
        </>
      )}
    </>
  );
}

function SyncButton() {
  return (
    <DialogButton title="Update from the feed" content={(close) => <SyncForm onDone={close} />}>Update now</DialogButton>
  );
}
