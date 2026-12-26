'use server';

import { revalidatePath } from 'next/cache';
import { count } from '@/lib/text';
import type { ActionResult } from '@/lib/action-result';
import { claimTask, markListSent, postponeTask, undoListSent, updateTasks, updateTasksByPhone } from '@/server/tasks';
import { deleteDraft, duplicateCampaign, moveCampaign, rewriteUnsent, saveCampaign, startCampaign, type CampaignInput } from '@/server/campaigns';
import { audienceFor } from '@/server/segments';
import { db } from '@/server/db';
import { UserError } from '@/server/errors';
import { oneOf, text, texts } from '@/server/form';
import { perform } from '@/server/guard';

const MODES = ['ONE_BY_ONE', 'BROADCAST'] as const;
const MOVES = ['pause', 'resume', 'cancel', 'finish'] as const;
/** What bulk updates may set. Opt-outs come from consent, not from here. */
const SETTABLE = ['NOT_SENT', 'SENT', 'DELIVERED', 'REPLIED', 'ORDERED', 'FAILED'] as const;

function readCampaignForm(data: FormData): CampaignInput {
  return {
    name: text(data, 'name'),
    segmentId: text(data, 'segmentId'),
    templateId: text(data, 'templateId') || null,
    mode: oneOf(text(data, 'mode'), MODES, 'ONE_BY_ONE'),
    messageBody: text(data, 'messageBody'),
    messageBodyB: text(data, 'messageBodyB'),
    productIds: texts(data, 'productIds'),
    mediaUrls: text(data, 'mediaUrls')?.split(',').map(s => s.trim()).filter(Boolean) || [],
    plannedOn: text(data, 'plannedOn'),
    ownerId: text(data, 'ownerId'),
    followUpDays: text(data, 'followUpDays') ? Number(text(data, 'followUpDays')) : null,
    notes: text(data, 'notes'),
  };
}

export async function saveCampaignForm(id: string | null, data: FormData): Promise<ActionResult> {
  return perform('campaigns.manage', async (user) => {
    const saved = await saveCampaign(user, id, readCampaignForm(data));
    return { href: `/campaigns/${saved}`, message: id ? 'Campaign saved' : 'Draft saved' };
  });
}

export async function start(id: string): Promise<ActionResult> {
  return perform('campaigns.manage', async (user) => {
    const people = await startCampaign(user, String(id));
    return { message: `Send list made for ${count(people, 'person', 'people')}. Nothing was sent.` };
  });
}

export async function move(id: string, move: string): Promise<ActionResult> {
  return perform('campaigns.manage', async (user) => {
    const to = oneOf(move, MOVES);
    if (!to) throw new UserError('That is not something this campaign can do.');
    await moveCampaign(user, String(id), to);
    revalidatePath(`/campaigns/${id}`);
    return { message: { pause: 'Paused', resume: 'Resumed', cancel: 'Cancelled', finish: 'Finished' }[to] };
  });
}

export async function duplicate(id: string): Promise<ActionResult> {
  return perform('campaigns.manage', async (user) => {
    const copy = await duplicateCampaign(user, String(id));
    return { href: `/campaigns/${copy}`, message: 'Copied as a new draft' };
  });
}

export async function removeDraft(id: string): Promise<ActionResult> {
  return perform('campaigns.manage', async (user) => {
    await deleteDraft(user, String(id));
    return { href: '/campaigns', message: 'Draft deleted' };
  });
}

export async function rewrite(id: string): Promise<ActionResult> {
  return perform('campaigns.manage', async (user) => {
    const changed = await rewriteUnsent(user, String(id));
    return { message: `${count(changed, 'unsent message')} updated with today's product details` };
  });
}

/** Three people from the segment, for the live preview, plus how many qualify. */
export async function previewAudience(segmentId: string): Promise<ActionResult<{ people: { name: string | null; phone: string }[]; eligible: number; messagedRecently: number }>> {
  return perform('campaigns.manage', async () => {
    const audience = await audienceFor(segmentId);
    if (!audience) throw new UserError('Pick a segment first.', { segmentId: 'Pick a segment' });
    return { data: audience };
  });
}

// ------------------------------------------------------------ send desk ---

/** Holds the message for whoever copies it, then hands the text over. */
export async function copyTask(taskId: string): Promise<ActionResult<{ text: string }>> {
  return perform('tasks.update', async (user) => {
    await claimTask(user, String(taskId));
    const task = await db.campaignTask.findUniqueOrThrow({ where: { id: String(taskId) }, select: { messageText: true } });
    return { data: { text: task.messageText } };
  });
}

/** After sending it by hand in WhatsApp. */
export async function markTaskSent(campaignId: string, taskId: string): Promise<ActionResult> {
  return perform('tasks.update', async (user) => {
    const result = await updateTasks(user, String(campaignId), [String(taskId)], { status: 'SENT' });
    return { message: result.campaignFinished ? 'Sent. That was the last one, so the campaign is finished.' : 'Recorded as sent', phoneStep: result.optOut?.listsOnPhone };
  });
}

export async function skipTask(campaignId: string, taskId: string): Promise<ActionResult> {
  return perform('tasks.update', async () => {
    await postponeTask(String(campaignId), String(taskId));
    return { message: 'Moved to the end of the list' };
  });
}

export async function setListSent(listId: string): Promise<ActionResult> {
  return perform('tasks.update', async (user) => {
    const result = await markListSent(user, String(listId));
    return {
      message: result.changed === 1 ? 'Marked as sent' : `${count(result.changed, 'person', 'people')} marked as sent`,
      phoneStep: result.optOut?.listsOnPhone,
    };
  });
}

export async function undoList(listId: string): Promise<ActionResult> {
  return perform('tasks.update', async (user) => {
    const result = await undoListSent(user, String(listId));
    return { message: `${count(result.changed, 'person', 'people')} put back to not sent` };
  });
}

// ------------------------------------------------------------ task list ---

export async function setTaskStatus(campaignId: string, ids: string[], data: FormData): Promise<ActionResult> {
  return perform('tasks.update', async (user) => {
    const status = oneOf(text(data, 'status'), SETTABLE, 'SENT');
    const result = await updateTasks(user, String(campaignId), Array.isArray(ids) ? ids.map(String) : [], {
      status,
      failureNote: status === 'FAILED' ? text(data, 'note') || 'Failed' : null,
      orderRef: status === 'ORDERED' ? text(data, 'orderRef') || null : null,
      orderAmount: status === 'ORDERED' ? text(data, 'orderAmount') || null : null,
    });
    return {
      message: result.campaignFinished
        ? `${count(result.changed, 'person', 'people')} updated. That was the last one, so the campaign is finished.`
        : `${count(result.changed, 'person', 'people')} updated${result.skippedOptedOut ? `, ${result.skippedOptedOut} skipped (opted out)` : ''}`,
      phoneStep: result.optOut?.listsOnPhone,
    };
  });
}

export async function setTaskStatusByPhone(campaignId: string, data: FormData): Promise<ActionResult> {
  return perform('tasks.update', async (user) => {
    const status = oneOf(text(data, 'status'), SETTABLE, 'SENT');
    const result = await updateTasksByPhone(user, String(campaignId), text(data, 'phones'), {
      status,
      failureNote: status === 'FAILED' ? text(data, 'note') || 'Failed' : null,
      orderRef: status === 'ORDERED' ? text(data, 'orderRef') || null : null,
      orderAmount: status === 'ORDERED' ? text(data, 'orderAmount') || null : null,
    });
    const extra = [
      result.notInCampaign.length ? `${count(result.notInCampaign.length, 'number')} not on this list` : '',
      result.unreadable.length ? `${count(result.unreadable.length, 'line', 'lines')} unreadable` : '',
    ].filter(Boolean).join(', ');
    return {
      message: `${count(result.changed, 'person', 'people')} updated${result.skippedOptedOut ? `, ${result.skippedOptedOut} skipped (opted out)` : ''}${extra ? `. ${extra}` : ''}`,
      phoneStep: result.optOut?.listsOnPhone,
    };
  });
}
