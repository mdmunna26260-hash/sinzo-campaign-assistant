'use server';

import type { ActionResult } from '@/lib/action-result';
import { addFeedSync } from '@/server/queue';
import { renameForMessages } from '@/server/products';
import { db } from '@/server/db';
import { text } from '@/server/form';
import { perform } from '@/server/guard';

export async function renameProduct(id: string, data: FormData): Promise<ActionResult> {
  return perform('products.manage', async (user) => {
    await renameForMessages(user, String(id), text(data, 'messageName'));
    return { message: 'Saved' };
  });
}

/** Starts a feed update in the background, if the feed is turned on. */
export async function startSync(): Promise<ActionResult> {
  return perform('products.manage', async (user) => {
    const run = await db.syncRun.create({ data: { source: 'FEED', trigger: 'MANUAL', startedById: user.id } });
    await addFeedSync({ runId: run.id, startedById: user.id, startedByName: user.name });
    return { message: 'Update started. Refresh in a moment to see the result.' };
  });
}

export async function saveProduct(id: string | null, data: FormData): Promise<ActionResult> {
  return perform('products.manage', async (user) => {
    const name = text(data, 'name')!;
    const messageName = text(data, 'messageName');
    const priceStr = text(data, 'price');
    const compareAtStr = text(data, 'compareAtPrice');
    const currency = text(data, 'currency') || 'BDT';
    const availability = text(data, 'availability') as any;
    const sku = text(data, 'sku');
    const category = text(data, 'category');
    const description = text(data, 'description');
    const imageUrl = text(data, 'imageUrl');
    const productUrl = text(data, 'productUrl');

    const updateData = {
      name,
      messageName,
      price: priceStr ? Number(priceStr) : null,
      compareAtPrice: compareAtStr ? Number(compareAtStr) : null,
      currency,
      availability,
      sku,
      category,
      description,
      imageUrl,
      productUrl,
      lastSyncedAt: new Date(),
    };

    if (id) {
      await db.product.update({ where: { id }, data: updateData });
    } else {
      await db.product.create({ data: { ...updateData, source: 'MANUAL', isActive: true } as any });
    }

    return { message: 'Product saved' };
  });
}
