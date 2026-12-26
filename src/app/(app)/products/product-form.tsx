'use client';

import { useRouter } from 'next/navigation';
import { Button } from '@/components/actions';
import { Field, Label, Input, Textarea, Select } from '@/components/ui';
import { saveProduct } from './actions';
import { useActionState } from 'react';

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

export function ProductForm({ initial, onDone }: { initial?: ProductRow; onDone: () => void }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(async (prev: any, formData: FormData) => {
    const res = await saveProduct(initial?.id ?? null, formData);
    if (res.error) return res;
    router.refresh();
    onDone();
    return res;
  }, { error: null });

  return (
    <form action={action} className="flex flex-col gap-4">
      {state.error && <div className="text-danger">{state.error}</div>}
      <Field>
        <Label>Name</Label>
        <Input name="name" defaultValue={initial?.name} required />
      </Field>
      <Field>
        <Label>Message Name (Optional)</Label>
        <Input name="messageName" defaultValue={initial?.messageName ?? ''} />
      </Field>
      <div className="flex gap-4">
        <Field className="flex-1">
          <Label>Price</Label>
          <Input name="price" type="number" step="0.01" defaultValue={initial?.price ?? ''} />
        </Field>
        <Field className="flex-1">
          <Label>Compare at Price</Label>
          <Input name="compareAtPrice" type="number" step="0.01" defaultValue={initial?.compareAtPrice ?? ''} />
        </Field>
        <Field className="w-24">
          <Label>Currency</Label>
          <Input name="currency" defaultValue={initial?.currency ?? 'BDT'} required />
        </Field>
      </div>
      <div className="flex gap-4">
        <Field className="flex-1">
          <Label>Availability</Label>
          <Select name="availability" defaultValue={initial?.availability ?? 'UNKNOWN'}>
            <option value="IN_STOCK">In Stock</option>
            <option value="OUT_OF_STOCK">Out of Stock</option>
            <option value="PREORDER">Preorder</option>
            <option value="UNKNOWN">Unknown</option>
          </Select>
        </Field>
        <Field className="flex-1">
          <Label>SKU</Label>
          <Input name="sku" defaultValue={initial?.sku ?? ''} />
        </Field>
        <Field className="flex-1">
          <Label>Category</Label>
          <Input name="category" defaultValue={initial?.category ?? ''} />
        </Field>
      </div>
      <Field>
        <Label>Description</Label>
        <Textarea name="description" defaultValue={initial?.description ?? ''} rows={3} />
      </Field>
      <Field>
        <Label>Image URL</Label>
        <Input name="imageUrl" type="url" defaultValue={initial?.imageUrl ?? ''} />
      </Field>
      <Field>
        <Label>Product Link</Label>
        <Input name="productUrl" type="url" defaultValue={initial?.productUrl ?? ''} />
      </Field>
      <div className="mt-4 flex justify-end gap-3">
        <Button type="button" tone="plain" onClick={onDone}>Cancel</Button>
        <Button type="submit" tone="primary" pending={pending}>Save</Button>
      </div>
    </form>
  );
}
