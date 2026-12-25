import { db } from '../db';

/**
 * The account that auto-send uses right now: the oldest one WhatsApp confirmed.
 * Nothing is sent while this is null, so an unlinked account never stalls a
 * campaign silently — the campaign page says what is waiting.
 */
export const linkedAccount = () =>
  db.whatsAppAccount.findFirst({
    where: { status: 'LINKED', jid: { not: null } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, label: true, phone: true },
  });

/** Whether any account was ever created, so the composer can offer auto-send. */
export const hasAccount = async () => (await db.whatsAppAccount.findFirst({ select: { id: true } })) !== null;

/** Just enough for the composer: can auto-send be picked, and on what. */
export async function autoSendOption() {
  const [any, linked] = await Promise.all([hasAccount(), linkedAccount()]);
  return { available: any, linked: linked?.label ?? null };
}
