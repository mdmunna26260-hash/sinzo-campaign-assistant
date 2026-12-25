'use server';

import type { ActionResult } from '@/lib/action-result';
import { perform } from '@/server/guard';
import { markAllRead } from '@/server/reminders';

export async function markAll(): Promise<ActionResult> {
  return perform('app.use', async (user) => {
    await markAllRead(user.id);
    return { message: 'All marked as read' };
  });
}
