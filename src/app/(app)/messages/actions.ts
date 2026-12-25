'use server';

import type { ActionResult } from '@/lib/action-result';
import {
  deleteQuickReply as removeReplyRow,
  deleteTemplate as removeTemplateRow,
  saveQuickReply as saveReplyRow,
  saveTemplate as saveTemplateRow,
} from '@/server/templates';
import { oneOf, text } from '@/server/form';
import { perform } from '@/server/guard';

const CATEGORIES = ['GREETING', 'OFFER', 'NEW_ARRIVAL', 'REMINDER', 'OTHER'] as const;
const TOPICS = ['PRICE', 'DELIVERY', 'STOCK', 'RETURNS', 'OTHER'] as const;

export async function saveTemplate(id: string | null, data: FormData): Promise<ActionResult> {
  return perform('templates.manage', async (user) => {
    await saveTemplateRow(user, id, {
      name: text(data, 'name'),
      category: oneOf(text(data, 'category'), CATEGORIES, 'OTHER'),
      body: text(data, 'body'),
    });
    return { message: id ? 'Template saved' : 'Template added' };
  });
}

export async function removeTemplate(id: string): Promise<ActionResult> {
  return perform('templates.manage', async (user) => {
    await removeTemplateRow(user, String(id));
    return { message: 'Template deleted' };
  });
}

export async function saveQuickReply(id: string | null, data: FormData): Promise<ActionResult> {
  return perform('templates.manage', async (user) => {
    await saveReplyRow(user, id, {
      shortcut: text(data, 'shortcut'),
      topic: oneOf(text(data, 'topic'), TOPICS, 'OTHER'),
      body: text(data, 'body'),
    });
    return { message: id ? 'Quick reply saved' : 'Quick reply added' };
  });
}

export async function removeQuickReply(id: string): Promise<ActionResult> {
  return perform('templates.manage', async (user) => {
    await removeReplyRow(user, String(id));
    return { message: 'Quick reply deleted' };
  });
}
