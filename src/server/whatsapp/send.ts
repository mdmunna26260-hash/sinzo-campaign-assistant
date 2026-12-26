import { Prisma } from '@/generated/prisma/client';
import { dayToDate, startOfDay, today, type Day } from '@/lib/dates';
import { finishDoneCampaigns } from '../campaign-state';
import { db } from '../db';
import { log } from '../log';
import { CAN_BE_MESSAGED } from '../segments';
import { getSettings } from '../settings';
import type { AckState, Outgoing } from './sessions';

/** A message stays reserved for a few minutes, so two passes never send it twice. */
const CLAIM_MS = 3 * 60_000;
/** Claims are held under a label, never a person: nobody typed these. */
const CLAIMED_BY = 'auto-send';
/**
 * One message per account per pass. The gap between messages is what actually
 * sets the pace, and sending one at a time keeps a mistake small.
 */
const PER_TICK = 1;

/**
 * Sends one message and returns WhatsApp's id for it, or null when the account
 * is not connected right now. The worker passes the linked socket; the tests
 * pass a fake, so the pacing rules are checked without touching WhatsApp.
 */
export type Deliver = (accountId: string, message: Outgoing) => Promise<string | null>;

export type TickResult = { sent: number; failed: number; waiting: number; paused: 'no-account' | 'paced' | 'idle' | null };

/**
 * One pass of the auto-sender: the oldest waiting message of the oldest running
 * auto-send campaign, sent from a linked account, as long as that account is
 * under its daily cap and enough time has passed since its last message.
 *
 * The consent gate is the same SQL every other part of the app uses, so somebody
 * who opted out — or whose number is on the opt-out list — is never picked, even
 * if they are still on a send list.
 */
export async function autoSendTick(deliver: Deliver, options: { now?: Date } = {}): Promise<TickResult> {
  const now = options.now ?? new Date();
  const settings = await getSettings();
  const day = today(settings.timezone, now);
  const result: TickResult = { sent: 0, failed: 0, waiting: 0, paused: null };

  // Somebody may have opted out since the list was made. Those messages are not
  // sent to them and are taken off the list, so the campaign can still finish and
  // the report tells the truth about them.
  if ((await sweepOptedOut()) > 0) await settle();

  
  const currentHour = now.getHours();
  if (currentHour < settings.activeSendWindowStart || currentHour >= settings.activeSendWindowEnd) {
    result.paused = 'idle'; // Paused outside business hours
    return result;
  }

  result.waiting = await waitingCount(day);
  if (result.waiting === 0) {
    result.paused = 'idle';
    return result;
  }

  const accounts = await db.whatsAppAccount.findMany({
    where: { status: 'LINKED', jid: { not: null } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, label: true },
  });
  if (accounts.length === 0) {
    result.paused = 'no-account';
    log.info('auto_send_waiting', { reason: 'no linked account', waiting: result.waiting });
    return result;
  }

  const tried = new Set<string>();
  let left = false;

  for (const account of accounts) {
    for (let n = 0; n < PER_TICK; n += 1) {
      const room = await accountRoom(account.id, day, now, settings);
      if (!room.ok) {
        result.paused ??= 'paced';
        break;
      }
      const claimed = await claimNext(day, tried);
      if (!claimed) {
        left = true;
        break;
      }
      tried.add(claimed.id);

      const outcome = await sendOne(deliver, account, claimed.id, now);
      if (outcome === 'sent') result.sent += 1;
      else if (outcome === 'failed') result.failed += 1;
      else if (outcome === 'offline') {
        // The socket is not open after all. Leave the rest for the next tick.
        result.paused = 'no-account';
        await settle();
        return result;
      }
    }
    if (left) break;
  }

  await settle();
  if (result.sent > 0 || result.failed > 0) log.info('auto_send', { sent: result.sent, failed: result.failed });
  return result;
}

/**
 * Marks messages of auto-send campaigns for people who can no longer be messaged.
 * The opt-out itself is already recorded where it happened; only the send list
 * needs catching up.
 */
async function sweepOptedOut(): Promise<number> {
  return db.$executeRaw(Prisma.sql`
    UPDATE "CampaignTask" t
    SET "status" = 'OPTED_OUT', "statusAt" = now(), "claimedById" = NULL, "claimedUntil" = NULL, "updatedAt" = now()
    FROM "Contact" c, "Campaign" p
    WHERE t."contactId" = c."id" AND t."campaignId" = p."id"
      AND t."status" = 'NOT_SENT'
      AND p."mode" = 'AUTO' AND p."status" IN ('ACTIVE', 'PAUSED')
      AND NOT (${CAN_BE_MESSAGED})`);
}

/** A campaign that just ran out of people is finished, the same as by hand. */
async function settle(): Promise<void> {
  await db.$transaction((tx) => finishDoneCampaigns(tx));
}

async function waitingCount(day: Day): Promise<number> {
  const rows = await db.$queryRaw<{ n: bigint }[]>(Prisma.sql`
    SELECT count(*)::bigint AS n
    FROM "CampaignTask" t
    JOIN "Contact" c ON c."id" = t."contactId"
    JOIN "Campaign" p ON p."id" = t."campaignId"
    WHERE t."status" = 'NOT_SENT' AND p."status" = 'ACTIVE' AND p."mode" = 'AUTO'
      AND p."plannedOn" <= ${dayToDate(day)} AND ${CAN_BE_MESSAGED}`);
  return Number(rows[0]?.n ?? 0);
}

type Room = { ok: true } | { ok: false; why: 'cap' | 'delay' };

/** The daily cap and the gap between two messages, per account. */
async function accountRoom(
  accountId: string,
  day: Day,
  now: Date,
  settings: Awaited<ReturnType<typeof getSettings>>,
): Promise<Room> {
  const [sentToday, last] = await Promise.all([
    db.campaignTask.count({ where: { accountId, sentAt: { gte: startOfDay(day, settings.timezone) } } }),
    db.campaignTask.findFirst({
      where: { accountId, sentAt: { not: null } },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true },
    }),
  ]);
  if (sentToday >= settings.autoSendDailyCap) return { ok: false, why: 'cap' };
  const gap = settings.autoSendDelaySeconds * 1000;
  if (last?.sentAt && now.getTime() - last.sentAt.getTime() < gap) return { ok: false, why: 'delay' };
  return { ok: true };
}

/** Reserves the next message, so two passes cannot pick the same one. */
async function claimNext(day: Day, tried: ReadonlySet<string>): Promise<{ id: string } | null> {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT t."id"
    FROM "CampaignTask" t
    JOIN "Contact" c ON c."id" = t."contactId"
    JOIN "Campaign" p ON p."id" = t."campaignId"
    WHERE t."status" = 'NOT_SENT'
      AND (t."claimedUntil" IS NULL OR t."claimedUntil" < now())
      AND p."status" = 'ACTIVE' AND p."mode" = 'AUTO'
      AND p."plannedOn" <= ${dayToDate(day)}
      AND ${CAN_BE_MESSAGED}
    ORDER BY p."plannedOn" ASC, t."position" ASC, t."id" ASC
    LIMIT 10`);

  for (const row of rows) {
    if (tried.has(row.id)) continue;
    const { count } = await db.campaignTask.updateMany({
      where: {
        id: row.id,
        status: 'NOT_SENT',
        OR: [{ claimedUntil: null }, { claimedUntil: { lt: new Date() } }],
      },
      data: { claimedById: CLAIMED_BY, claimedUntil: new Date(Date.now() + CLAIM_MS) },
    });
    if (count === 1) return { id: row.id };
  }
  return null;
}

type Outcome = 'sent' | 'failed' | 'offline' | 'skipped';

async function sendOne(
  deliver: Deliver,
  account: { id: string; label: string },
  taskId: string,
  now: Date,
): Promise<Outcome> {
  const task = await db.campaignTask.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      messageText: true,
      contact: { select: { phone: true } },
      campaign: {
        select: {
          id: true,
          mediaUrls: true,
          products: { orderBy: { position: 'asc' }, select: { product: { select: { imageUrl: true } } } },
        },
      },
    },
  });
  if (!task?.contact) {
    await release(taskId, 'This person was removed, so nothing was sent.');
    return 'skipped';
  }

  // Checked again, right before sending: an opt-out may have arrived a second ago.
  const stopped = await db.suppression.findUnique({ where: { phone: task.contact.phone }, select: { id: true } });
  if (stopped) {
    await db.campaignTask.updateMany({
      where: { id: taskId, status: 'NOT_SENT' },
      data: { status: 'OPTED_OUT', statusAt: now, claimedById: null, claimedUntil: null, failureNote: null },
    });
    return 'skipped';
  }

  const imageUrl = task.campaign.mediaUrls.length > 0 ? task.campaign.mediaUrls[0] : (task.campaign.products.find((row) => row.product.imageUrl)?.product.imageUrl ?? null);
  const jid = `${task.contact.phone.replace(/\D/g, '')}@s.whatsapp.net`;

  let externalId: string | null;
  try {
    externalId = await deliver(account.id, { jid, text: task.messageText, imageUrl });
  } catch (error) {
    log.error('auto_send_failed', error, { account: account.id });
    await db.campaignTask.update({
      where: { id: taskId },
      data: {
        status: 'FAILED', statusAt: now, claimedById: null, claimedUntil: null,
        failureNote: 'The linked account could not send this message.',
      },
    });
    return 'failed';
  }

  if (!externalId) {
    // Not connected after all. Give the message back without blaming anyone.
    await release(taskId);
    return 'offline';
  }

  await db.campaignTask.update({
    where: { id: taskId },
    data: {
      status: 'SENT', sentAt: now, statusAt: now, accountId: account.id, externalId,
      claimedById: null, claimedUntil: null, failureNote: null,
    },
  });
  return 'sent';
}

async function release(taskId: string, note?: string): Promise<void> {
  await db.campaignTask.updateMany({
    where: { id: taskId, status: 'NOT_SENT' },
    data: { claimedById: null, claimedUntil: null, ...(note ? { failureNote: note } : {}) },
  });
}

/**
 * What WhatsApp reported later about a message it was given. Only tasks that are
 * still "Sent" change: a reply or an order is a stronger fact than a delivery
 * receipt, so a late ack never overwrites what a person recorded.
 */
export async function applyAck(externalId: string, state: AckState, at = new Date()): Promise<boolean> {
  if (!externalId) return false;
  if (state === 'FAILED') {
    const { count } = await db.campaignTask.updateMany({
      where: { externalId, status: 'SENT' },
      data: { status: 'FAILED', statusAt: at, sentAt: null, failureNote: 'WhatsApp reported an error for this message.' },
    });
    return count > 0;
  }
  const { count } = await db.campaignTask.updateMany({
    where: { externalId, status: 'SENT' },
    data: { status: 'DELIVERED', statusAt: at, deliveredAt: at },
  });
  return count > 0;
}

const ACCOUNT_ORDER = { LINKED: 0, OFFLINE: 1, WAITING: 2 } as const;

/** What the campaign page shows about auto-send, so nobody has to guess. */
export async function autoSendStatus(campaignId: string) {
  const settings = await getSettings();
  const day = today(settings.timezone);
  const [accounts, sentToday, last, waiting] = await Promise.all([
    db.whatsAppAccount.findMany({
      orderBy: { createdAt: 'asc' },
      select: { label: true, phone: true, status: true },
    }),
    db.campaignTask.count({ where: { campaignId, sentAt: { gte: startOfDay(day, settings.timezone) } } }),
    db.campaignTask.findFirst({
      where: { campaignId, sentAt: { not: null } },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true },
    }),
    db.campaignTask.count({ where: { campaignId, status: 'NOT_SENT' } }),
  ]);
  const account = [...accounts].sort((a, b) => ACCOUNT_ORDER[a.status] - ACCOUNT_ORDER[b.status])[0] ?? null;
  return {
    account,
    sentToday,
    lastSentAt: last?.sentAt ?? null,
    waiting,
    delaySeconds: settings.autoSendDelaySeconds,
    dailyCap: settings.autoSendDailyCap,
  };
}

/**
 * Handles incoming messages from WhatsApp.
 */
export async function handleIncomingMessage(msg: any, accountId: string): Promise<void> {
  const phone = msg.key.remoteJid?.split('@')[0];
  if (!phone) return;
  const externalId = msg.key.id;
  const text = msg.message?.conversation || msg.message?.extendedTextMessage?.text || '';
  
  if (!text) return;

  
  const settings = await getSettings();
  const lowerText = text.toLowerCase().trim();
  const isOptOut = settings.optOutKeywords.some((kw) => {
    const k = kw.toLowerCase();
    return lowerText === k || lowerText.startsWith(k + ' ') || lowerText.endsWith(' ' + k) || lowerText.includes(' ' + k + ' ');
  });

  const contact = await db.contact.findUnique({ where: { phone } });

  // TEMPORARY MARKER
  
  if (isOptOut) {
    const existingOptOut = await db.suppression.findUnique({ where: { phone } });
    if (!existingOptOut) {
      await db.suppression.create({
        data: {
          phone,
          reason: 'KEYWORD',
          keyword: lowerText.slice(0, 50),
          via: 'CONVERSATION',
          optedOutOn: new Date(),
        }
      });
    }

    if (contact && contact.consentStatus !== 'OPTED_OUT') {
      await db.consentEvent.create({
        data: {
          contactId: contact.id,
          status: 'OPTED_OUT',
          source: 'Auto Opt-out from Reply',
          occurredOn: new Date(),
          via: 'CONVERSATION',
        }
      });
      await db.contact.update({
        where: { id: contact.id },
        data: { consentStatus: 'OPTED_OUT', consentDate: new Date() }
      });
    }
  } else if (settings.botEnabled && settings.botRules && Array.isArray(settings.botRules)) {
    // Check auto-responder rules
    const rules = settings.botRules as any[];
    for (const rule of rules) {
      if (rule.trigger && rule.reply) {
        if (lowerText === rule.trigger.toLowerCase().trim()) {
          const newMsg = await db.chatMessage.create({
            data: {
              contactId: contact ? contact.id : (await db.contact.findUnique({ where: { phone } }))!.id,
              direction: 'OUTBOUND',
              text: rule.reply,
              accountId,
              isRead: true,
            }
          });
          
          const queue = await import('@/server/queue');
          await queue.addSendChat({ messageId: newMsg.id });
          break; // Reply to first match only
        }
      }
    }
  }


  
  if (contact) {
    await db.chatMessage.create({
      data: {
        contactId: contact.id,
        direction: 'INBOUND',
        text,
        externalId,
        accountId,
        isRead: false,
      },
    });
  } else {
    const newContact = await db.contact.create({ data: { phone, name: 'Unknown' } });
    await db.chatMessage.create({
      data: {
        contactId: newContact.id,
        direction: 'INBOUND',
        text,
        externalId,
        accountId,
        isRead: false,
      },
    });
  }
}
