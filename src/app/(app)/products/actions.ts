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
