'use server';

import { randomUUID } from 'node:crypto';
import type { ActionResult } from '@/lib/action-result';
import { audit } from '@/server/audit';
import { db } from '@/server/db';
import { UserError } from '@/server/errors';
import { text } from '@/server/form';
import { perform } from '@/server/guard';

/** Starts a new link: the worker opens a socket and stores the QR code for the page to draw. */
export async function connectAccount(data: FormData): Promise<ActionResult> {
  return perform('settings.manage', async (user) => {
    const label = text(data, 'label').slice(0, 60) || 'My WhatsApp';
    const account = await db.whatsAppAccount.create({ data: { label, authDir: `acct_${randomUUID()}` } });
    await audit(db, user, {
      action: 'whatsapp.connect',
      entityType: 'whatsapp_account',
      entityId: account.id,
      summary: `Started linking a WhatsApp account named "${label}"`,
    });
    return { message: 'Scan the code with your phone to finish linking' };
  });
}

/** Asks the worker to open the socket again; a still-valid session signs back in without a new scan. */
export async function reconnectAccount(id: string, _data: FormData): Promise<ActionResult> {
  return perform('settings.manage', async (user) => {
    const account = await db.whatsAppAccount.findUnique({ where: { id } });
    if (!account) throw new UserError('That account is no longer here.');
    if (account.status !== 'OFFLINE') throw new UserError('Only an offline account needs reconnecting.');
    await db.whatsAppAccount.update({ where: { id }, data: { status: 'WAITING', qr: null, qrAt: null } });
    await audit(db, user, {
      action: 'whatsapp.reconnect',
      entityType: 'whatsapp_account',
      entityId: id,
      summary: `Reconnecting the WhatsApp account "${account.label}"`,
    });
    return { message: 'Reconnecting…' };
  });
}

/** Removes the row; on its next tick the worker closes the socket and deletes the saved keys. */
export async function removeAccount(id: string, _data: FormData): Promise<ActionResult> {
  return perform('settings.manage', async (user) => {
    const account = await db.whatsAppAccount.findUnique({ where: { id } });
    if (!account) return { message: 'That account is already gone.' };
    await db.whatsAppAccount.delete({ where: { id } });
    await audit(db, user, {
      action: 'whatsapp.remove',
      entityType: 'whatsapp_account',
      entityId: id,
      summary: `Removed the WhatsApp account "${account.label}" and its saved keys`,
    });
    return { message: 'Account removed' };
  });
}
