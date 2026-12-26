'use server';

import type { ActionResult } from '@/lib/action-result';
import { text } from '@/server/form';
import { perform } from '@/server/guard';
import { saveFeed, saveSettings, type SettingsSection } from '@/server/settings';

const SECTIONS = ['customers', 'sending', 'products', 'bot', 'privacy'] as const;
const isSection = (value: string): value is SettingsSection => (SECTIONS as readonly string[]).includes(value);

const on = (data: FormData, name: string) => data.get(name) === 'on';
const list = (value: string) => value.split(/[,;\n]/).map((part) => part.trim()).filter(Boolean).slice(0, 40);

export async function saveSection(section: string, data: FormData): Promise<ActionResult> {
  return perform('settings.manage', async (user) => {
    if (!isSection(section)) throw new Error('Unknown settings section');
    let input: Record<string, unknown>;
    if (section === 'customers') {
      input = { allowForeignNumbers: on(data, 'allowForeignNumbers'), nameFallback: text(data, 'nameFallback'), optOutKeywords: list(text(data, 'optOutKeywords')) };
    } else if (section === 'sending') {
      input = {
        followUpDays: text(data, 'followUpDays'), broadcastListSize: text(data, 'broadcastListSize'),
        monthlyBroadcastLimit: text(data, 'monthlyBroadcastLimit'), openChatLinks: on(data, 'openChatLinks'), activeSendWindowStart: text(data, 'activeSendWindowStart'), activeSendWindowEnd: text(data, 'activeSendWindowEnd'),
      };
    } else if (section === 'bot') {
      input = { botEnabled: on(data, 'botEnabled'), botRules: JSON.parse(text(data, 'botRules') || '[]') };
    } else if (section === 'products') {
      input = { staleProductDays: text(data, 'staleProductDays'), catalogCountryOfOrigin: text(data, 'catalogCountryOfOrigin') || null };
    } else {
      input = {
        keepConversationsMonths: text(data, 'keepConversationsMonths'),
        keepMessagesMonths: text(data, 'keepMessagesMonths'),
        keepAuditMonths: text(data, 'keepAuditMonths'),
      };
    }
    await saveSettings(user, section, input);
    return { message: 'Settings saved' };
  });
}

export async function saveFeedForm(data: FormData): Promise<ActionResult> {
  return perform('settings.manage', async (user) => {
    await saveFeed(user, {
      feedEnabled: on(data, 'feedEnabled'),
      feedUrl: text(data, 'feedUrl'),
      feedEveryHours: text(data, 'feedEveryHours'),
      token: text(data, 'token'),
      removeToken: on(data, 'removeToken'),
    });
    return { message: 'Feed settings saved' };
  });
}
