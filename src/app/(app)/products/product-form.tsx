'use client';

import { ActionForm, AreaField, SelectField, SubmitButton, TextField } from '@/components/form';

import { saveProduct } from './actions';

type ProductRow = {
  id?: string;
  name: string;
  messageName?: string | null;
  sku?: string | null;
  price?: string | null;
  compareAtPrice?: string | null;
  currency: string;
  availability: string;
  category?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  productUrl?: string | null;
};

/** Add or edit one catalog row. The dialog closes when the save succeeds. */
export function ProductForm({ initial, onDone }: { initial?: ProductRow; onDone: () => void }) {
  return (
    <ActionForm action={saveProduct.bind(null, initial?.id ?? null)} onDone={onDone} className="flex flex-col gap-4">
      <TextField label="Name" name="name" defaultValue={initial?.name} required autoFocus />
      <TextField label="Message name" name="messageName" optional defaultValue={initial?.messageName ?? ''} hint="Used by the {product} placeholder when it differs from the catalog name." />
      <div className="flex gap-4">
        <TextField className="flex-1" label="Price" name="price" type="number" step="0.01" optional defaultValue={initial?.price ?? ''} />
        <TextField className="flex-1" label="Compare at price" name="compareAtPrice" type="number" step="0.01" optional defaultValue={initial?.compareAtPrice ?? ''} />
        <TextField className="w-24" label="Currency" name="currency" defaultValue={initial?.currency ?? 'BDT'} required />
      </div>
      <div className="flex gap-4">
        <SelectField className="flex-1" label="Availability" name="availability" defaultValue={initial?.availability ?? 'UNKNOWN'}>
          <option value="IN_STOCK">In stock</option>
          <option value="OUT_OF_STOCK">Out of stock</option>
          <option value="PREORDER">Preorder</option>
          <option value="UNKNOWN">Unknown</option>
        </SelectField>
        <TextField className="flex-1" label="SKU" name="sku" optional defaultValue={initial?.sku ?? ''} />
        <TextField className="flex-1" label="Category" name="category" optional defaultValue={initial?.category ?? ''} />
      </div>
      <AreaField label="Description" name="description" optional rows={3} defaultValue={initial?.description ?? ''} />
      <TextField label="Image URL" name="imageUrl" type="url" optional defaultValue={initial?.imageUrl ?? ''} />
      <TextField label="Product link" name="productUrl" type="url" optional defaultValue={initial?.productUrl ?? ''} />
      <div className="mt-2 flex justify-end gap-3">
        <SubmitButton busy="Saving…">{initial ? 'Save changes' : 'Add product'}</SubmitButton>
      </div>
    </ActionForm>
  );
}
