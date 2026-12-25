import type { ConversationOutcome, OptOutReason, QuickReplyTopic, RecordVia, TemplateCategory } from '@/generated/prisma/client';

/**
 * Names shown in the interface. Kept out of server modules so pages and forms
 * can use them without pulling the database into the browser.
 */
export const OUTCOME_NAMES: Record<ConversationOutcome, string> = {
  ANSWERED: 'Question answered',
  INTERESTED: 'Interested',
  ORDERED: 'Ordered',
  COMPLAINT: 'Complaint',
  OPTED_OUT: 'Asked to stop messages',
  NO_ACTION: 'Nothing to do',
};

export const OUTCOME_VALUES = ['ANSWERED', 'INTERESTED', 'ORDERED', 'COMPLAINT', 'OPTED_OUT', 'NO_ACTION'] as const satisfies readonly ConversationOutcome[];

export const CATEGORY_NAMES: Record<TemplateCategory, string> = { GREETING: 'Greeting', OFFER: 'Offer', NEW_ARRIVAL: 'New arrival', REMINDER: 'Reminder', OTHER: 'Other' };
export const TOPIC_NAMES: Record<QuickReplyTopic, string> = { PRICE: 'Price', DELIVERY: 'Delivery', STOCK: 'Stock', RETURNS: 'Returns', OTHER: 'Other' };
export const OPT_OUT_REASONS: Record<OptOutReason, string> = { KEYWORD: 'Wrote an opt-out word', ASKED: 'Asked to stop', BLOCKED: 'Blocked us', OTHER: 'Other reason' };
export const VIA_NAMES: Record<RecordVia, string> = {
  MANUAL: 'By hand', BULK: 'Bulk change', IMPORT: 'Import', CONVERSATION: 'From a conversation', CAMPAIGN: 'From a campaign', CORRECTION: 'Correction',
};
export const SAVED_NAMES: Record<'YES' | 'NO' | 'UNKNOWN', string> = { YES: 'Yes', NO: 'No', UNKNOWN: 'Not known' };
