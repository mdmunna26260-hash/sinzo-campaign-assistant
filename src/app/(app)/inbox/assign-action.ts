'use server';

import { db } from '@/server/db';
import { requireUser } from '@/server/guard';

export async function assignContact(contactId: string, userId: string | null) {
  await requireUser();
  await db.contact.update({
    where: { id: contactId },
    data: { assignedToId: userId }
  });
  return { success: true };
}
