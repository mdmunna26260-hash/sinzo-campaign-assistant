import type { Metadata } from 'next';
import { PageHeader } from '@/components/ui';
import { ImportWizard } from '@/components/import/wizard';
import { requireUser } from '@/server/guard';

export const metadata: Metadata = { title: 'Import products' };

export default async function ImportProductsPage() {
  await requireUser('products.manage');
  return (
    <div className="max-w-6xl">
      <PageHeader title="Import products" back={{ href: '/products', label: 'Products' }}>
        The CSV you export from the Sinzo admin panel. Upload it whenever products change.
      </PageHeader>
      <ImportWizard
        kind="PRODUCTS"
        backHref="/products"
        lead="Names, prices, stock and links are matched by name or SKU. Products missing from the file stay as they are, unless you say the file has everything."
      />
    </div>
  );
}
