import type { Env } from '../env';
import { consentProblem, type MessagingProvider } from './types';

/** The version in Meta's template documentation. Check for a newer one before going live. */
const GRAPH_VERSION = 'v23.0';

type CloudSettings = Pick<Env, 'WHATSAPP_CLOUD_PHONE_NUMBER_ID' | 'WHATSAPP_CLOUD_APPROVED_TEMPLATES'>;

/**
 * Sandbox for Meta's official WhatsApp Cloud API. It checks consent and the
 * template, then builds the request it would make. This file has no network
 * code, so it cannot send. Going live needs the owner's written approval, real
 * credentials and new code: see docs/WHATSAPP-POLICY.md.
 */
export function cloudApiAdapter(settings: CloudSettings): MessagingProvider {
  const approved = new Set((settings.WHATSAPP_CLOUD_APPROVED_TEMPLATES ?? '').split(',').map((name) => name.trim()).filter(Boolean));
  return {
    id: 'cloud_api',
    name: 'WhatsApp Cloud API (sandbox, cannot send)',
    canSend: false,
    prepare(message) {
      const problem = consentProblem(message);
      if (problem) return { kind: 'refused', reason: problem };
      const { template } = message;
      if (!template) return { kind: 'refused', reason: 'Campaigns through the Cloud API need a message template.' };
      if (!approved.has(template.name)) return { kind: 'refused', reason: `"${template.name}" is not on the list of templates Meta approved.` };
      return {
        kind: 'dry-run',
        request: {
          method: 'POST',
          url: `https://graph.facebook.com/${GRAPH_VERSION}/${settings.WHATSAPP_CLOUD_PHONE_NUMBER_ID ?? '<phone-number-id>'}/messages`,
          body: {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: message.phone,
            type: 'template',
            template: {
              name: template.name,
              language: { code: template.language },
              components: template.variables.length
                ? [{ type: 'body', parameters: template.variables.map((text) => ({ type: 'text', text })) }]
                : [],
            },
          },
        },
      };
    },
  };
}
