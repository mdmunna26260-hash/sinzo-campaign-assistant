'use client';

import { DialogButton } from '@/components/actions';
import { Badge, Table, Td, Th, type BadgeTone } from '@/components/ui';
import { formatPrice } from '@/lib/money';
import { count } from '@/lib/text';
import { RenameForm } from './rename-form';
import { ProductForm } from './product-form';

const STOCK: Record<string, { label: string; tone: BadgeTone }> = {
  IN_STOCK: { label: 'In stock', tone: 'ok' },
  OUT_OF_STOCK: { label: 'Sold out', tone: 'danger' },
  PREORDER: { label: 'Pre-order', tone: 'warn' },
  UNKNOWN: { label: 'Unknown', tone: 'plain' },
};

type Row = {
  id: string;
  name: string;
  messageName: string | null;
  sku: string | null;
  price: string | null;
  compareAt: string | null;
  currency: string;
  availability: string;
  category: string | null;
  updated: string;
  stale: boolean;
  problems: string[];
  isDemo: boolean;
  description?: string | null;
  imageUrl?: string | null;
  productUrl?: string | null;
};

export function ProductTable({ rows, mayManage, staleAfterDays }: { rows: Row[]; mayManage: boolean; staleAfterDays: number }) {
  return (
    <Table label="Products" className="min-w-[52rem]">
      <thead>
        <tr>
          <Th>Product</Th>
          <Th className="max-md:hidden">SKU</Th>
          <Th>Price</Th>
          <Th>Stock</Th>
          <Th className="max-lg:hidden">Category</Th>
          <Th className="max-lg:hidden">Updated</Th>
          <Th className="w-px min-w-28"><span className="sr-only">Actions</span></Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const stock = STOCK[row.availability] ?? STOCK.UNKNOWN!;
          return (
            <tr key={row.id}>
              <Td className="w-full md:w-auto">
                <span className="font-medium break-words">{row.name}</span>
                {row.isDemo && <span className="ml-2"><Badge tone="brass">Sample</Badge></span>}
                {row.messageName && row.messageName !== row.name && (
                  <span className="block text-muted">Messages say: {row.messageName}</span>
                )}
                {row.problems.length > 0 && (
                  <span className="mt-1 block text-sm text-warn">{row.problems.join(', ')}</span>
                )}
                <span className="mt-1 flex flex-wrap gap-1.5 md:hidden">
                  {row.category && <Badge>{row.category}</Badge>}
                  <Badge tone={stock.tone}>{stock.label}</Badge>
                </span>
              </Td>
              <Td className="max-md:hidden tabular-nums text-muted">{row.sku ?? '—'}</Td>
              <Td className="whitespace-nowrap">
                {formatPrice(row.price, row.currency) || <span className="text-muted">No price</span>}
                {row.compareAt && <span className="ml-1.5 text-muted line-through">{formatPrice(row.compareAt, row.currency)}</span>}
              </Td>
              <Td><Badge tone={stock.tone}>{stock.label}</Badge></Td>
              <Td className="max-lg:hidden">{row.category ?? '—'}</Td>
              <Td className="max-lg:hidden whitespace-nowrap">
                <span className={row.stale ? 'text-warn' : undefined}>{row.updated}</span>
                {row.stale && <span className="block text-sm">over {count(staleAfterDays, 'day')} old</span>}
              </Td>
              <Td className="text-right">
                {mayManage && (<>
                  <DialogButton
                    title="Name in messages"
                    content={(close) => <RenameForm id={row.id} initial={row.messageName ?? ''} onDone={close} />}
                  >
                    Rename
                  </DialogButton>
                  <DialogButton
                    title="Edit Product"
                    content={(close) => <ProductForm initial={row} onDone={close} />}
                  >
                    Edit
                  </DialogButton>
                  </>
                )}
              </Td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
