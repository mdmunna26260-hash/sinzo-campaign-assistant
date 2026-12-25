import type { QuickReplyTopic, TemplateCategory } from '@/generated/prisma/client';
import { findTokens, MAX_MESSAGE_LENGTH, MESSAGE_VARIABLES, REPLY_VARIABLES } from '@/lib/message';
import { clean, cleanMultiline, count } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { db, type Tx } from './db';
import { UserError } from './errors';

export { CATEGORY_NAMES, TOPIC_NAMES } from '@/lib/labels';
/** WhatsApp Business holds 50 quick replies. */
export const MAX_QUICK_REPLIES = 50;

function readBody(input: string, allowed: readonly string[]): string {
  const body = cleanMultiline(input);
  if (!body) throw new UserError('Write the message.', { body: 'Write the message' });
  if (body.length > MAX_MESSAGE_LENGTH) throw new UserError('This message is too long.', { body: `Keep it under ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters` });
  const unknown = findTokens(body).find((token) => !allowed.includes(token.key));
  if (unknown) {
    const message = `${unknown.raw} is not a variable here. Use ${allowed.map((key) => `{${key}}`).join(', ')}.`;
    throw new UserError(message, { body: message });
  }
  return body;
}

export async function listTemplates(includeArchived = false) {
  return db.messageTemplate.findMany({
    where: includeArchived ? {} : { isArchived: false },
    orderBy: [{ isArchived: 'asc' }, { category: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { campaigns: true } } },
  });
}

export async function saveTemplate(actor: Actor, id: string | null, input: { name: string; category: TemplateCategory; body: string }): Promise<string> {
  const name = clean(input.name)?.slice(0, 80);
  if (!name) throw new UserError('Give the template a name.', { name: 'Give the template a name' });
  const data = { name, category: input.category, body: readBody(input.body, MESSAGE_VARIABLES) };
  const taken = await db.messageTemplate.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, NOT: id ? { id } : undefined } });
  if (taken) throw new UserError(`You already have a template called ${taken.name}.`, { name: 'This name is taken' });
  return db.$transaction(async (tx) => {
    const template = id
      ? await tx.messageTemplate.update({ where: { id }, data })
      : await tx.messageTemplate.create({ data: { ...data, createdById: actor.id } });
    await audit(tx, actor, { action: id ? 'template.update' : 'template.create', entityType: 'template', entityId: template.id, summary: `${id ? 'Changed' : 'Created'} the template ${name}` });
    return template.id;
  });
}

/** Campaigns keep their own copy of the text, so removing a template never changes them. */
export async function deleteTemplate(actor: Actor, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const template = await tx.messageTemplate.delete({ where: { id } });
    await audit(tx, actor, { action: 'template.delete', entityType: 'template', entityId: id, summary: `Deleted the template ${template.name}` });
  });
}

// ------------------------------------------------------- quick replies ---

export const listQuickReplies = () => db.quickReply.findMany({ orderBy: [{ topic: 'asc' }, { shortcut: 'asc' }] });

export async function saveQuickReply(actor: Actor, id: string | null, input: { shortcut: string; topic: QuickReplyTopic; body: string }): Promise<string> {
  const shortcut = `/${input.shortcut.trim().replace(/^\/+/, '').toLowerCase()}`;
  if (!/^\/[\p{L}\p{M}\p{N}_-]{1,24}$/u.test(shortcut)) {
    const message = 'Use up to 24 letters, digits or dashes, without spaces';
    throw new UserError(`${message}.`, { shortcut: message });
  }
  const data = { shortcut, topic: input.topic, body: readBody(input.body, REPLY_VARIABLES) };
  const taken = await db.quickReply.findFirst({ where: { shortcut, NOT: id ? { id } : undefined } });
  if (taken) throw new UserError(`${shortcut} is already used.`, { shortcut: 'Already used' });
  if (!id && (await db.quickReply.count()) >= MAX_QUICK_REPLIES) throw new UserError(`WhatsApp Business holds up to ${count(MAX_QUICK_REPLIES, 'quick reply', 'quick replies')}. Delete one first.`);
  return db.$transaction(async (tx) => {
    const reply = id ? await tx.quickReply.update({ where: { id }, data }) : await tx.quickReply.create({ data });
    await audit(tx, actor, { action: id ? 'quick_reply.update' : 'quick_reply.create', entityType: 'quick_reply', entityId: reply.id, summary: `${id ? 'Changed' : 'Created'} the quick reply ${shortcut}` });
    return reply.id;
  });
}

export async function deleteQuickReply(actor: Actor, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const reply = await tx.quickReply.delete({ where: { id } });
    await audit(tx, actor, { action: 'quick_reply.delete', entityType: 'quick_reply', entityId: id, summary: `Deleted the quick reply ${reply.shortcut}` });
  });
}

// ------------------------------------------------------------ starters ---

const STOP = 'Reply STOP if you do not want these messages.';

const TEMPLATES: { name: string; category: TemplateCategory; body: string }[] = [
  { name: 'Welcome', category: 'GREETING', body: `Hi {name}, this is Sinzo. Thank you for joining our list. You will be the first to hear about new styles and offers.\n\n${STOP}` },
  { name: 'Offer on one product', category: 'OFFER', body: `Hi {name}, {product_name} is {price} at Sinzo right now.\n\nSee it here: {product_link}\n\n${STOP}` },
  { name: 'New arrival, for broadcasts', category: 'NEW_ARRIVAL', body: `New at Sinzo: {product_name}, {price}.\n\nSee it here: {product_link}\n\n${STOP}` },
  { name: 'New arrival in Bangla', category: 'NEW_ARRIVAL', body: 'আসসালামু আলাইকুম {name}, Sinzo-তে নতুন এসেছে {product_name}। দাম {price}।\n\nদেখুন এখানে: {product_link}\n\nএই মেসেজ আর না চাইলে STOP লিখে রিপ্লাই করুন।' },
  { name: 'Reminder about a product', category: 'REMINDER', body: `Hi {name}, you asked about {product_name}. It is {price}, and you can order it here: {product_link}\n\nAny questions about the size? Just reply.\n\n${STOP}` },
];

/** Delivery and exchange facts come from sinzooffcial.com. The owner should check them. */
const QUICK_REPLIES: { shortcut: string; topic: QuickReplyTopic; body: string }[] = [
  { shortcut: '/price', topic: 'PRICE', body: '{product_name} is {price}. You can order it here: {product_link}' },
  { shortcut: '/delivery', topic: 'DELIVERY', body: 'Delivery takes 1 to 2 days in Dhaka (৳80) and 2 to 4 days elsewhere (৳140).' },
  { shortcut: '/stock', topic: 'STOCK', body: '{product_name} is {stock}. Which size do you need?' },
  { shortcut: '/exchange', topic: 'RETURNS', body: 'You can check the product before you accept the delivery. We exchange it within 2 days if it is undamaged and the tags are still on.' },
];

/** Adds the starter texts, once, to an empty library. */
export async function addStarters(tx: Tx): Promise<void> {
  if ((await tx.messageTemplate.count()) === 0) await tx.messageTemplate.createMany({ data: TEMPLATES });
  if ((await tx.quickReply.count()) === 0) await tx.quickReply.createMany({ data: QUICK_REPLIES });
}
