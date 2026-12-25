import { env, type Env } from '../env';
import { cloudApiAdapter } from './cloud-api';
import { manualAdapter } from './manual';
import type { MessagingProvider } from './types';

export type { MessagingProvider, OutgoingMessage, Prepared } from './types';

/** Manual unless WHATSAPP_PROVIDER=cloud_api, which switches on a sandbox that cannot send. */
export function getProvider(settings: Env = env()): MessagingProvider {
  return settings.WHATSAPP_PROVIDER === 'cloud_api' ? cloudApiAdapter(settings) : manualAdapter;
}
