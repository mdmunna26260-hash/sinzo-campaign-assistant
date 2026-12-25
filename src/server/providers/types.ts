/** Everything an adapter needs to know about one message. */
export type OutgoingMessage = {
  phone: string;
  text: string;
  consent: { status: 'UNKNOWN' | 'OPTED_IN' | 'OPTED_OUT'; source: string | null; date: Date | null };
  onOptOutList: boolean;
  /** Only the Cloud API uses templates. */
  template?: { name: string; language: string; variables: readonly string[] };
};

export type Prepared =
  /** Text for a person to copy, or a link that opens the chat with it. */
  | { kind: 'by-hand'; text: string; chatLink: string }
  /** What the Cloud API would be asked to do. It was not asked. */
  | { kind: 'dry-run'; request: { method: 'POST'; url: string; body: unknown } }
  | { kind: 'refused'; reason: string };

/**
 * The one place a message could leave the app from. There is no `send` here on
 * purpose: adapters only prepare. A person sends, in WhatsApp itself.
 */
export interface MessagingProvider {
  readonly id: 'manual' | 'cloud_api';
  readonly name: string;
  readonly canSend: false;
  prepare(message: OutgoingMessage): Prepared;
}

/** The same for every adapter: no recorded yes, no message. */
export function consentProblem({ consent, onOptOutList }: OutgoingMessage): string | null {
  if (onOptOutList || consent.status === 'OPTED_OUT') return 'This person opted out.';
  if (consent.status !== 'OPTED_IN' || !consent.source || !consent.date) return 'No yes with a source and a date is recorded for this person.';
  return null;
}
