import { phoneDigits } from '@/lib/phone-format';
import { consentProblem, type MessagingProvider } from './types';

/** wa.me links are WhatsApp's official way to open a chat with the text filled in. */
export const chatLink = (phone: string, text: string) => `https://wa.me/${phoneDigits(phone)}?text=${encodeURIComponent(text)}`;

/** The default. It makes no network calls: a person copies the text and presses send in WhatsApp. */
export const manualAdapter: MessagingProvider = {
  id: 'manual',
  name: 'By hand in WhatsApp',
  canSend: false,
  prepare(message) {
    const problem = consentProblem(message);
    if (problem) return { kind: 'refused', reason: problem };
    return { kind: 'by-hand', text: message.text, chatLink: chatLink(message.phone, message.text) };
  },
};
