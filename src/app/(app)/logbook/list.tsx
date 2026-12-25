'use client';

import Link from 'next/link';
import { ActionButton } from '@/components/actions';
import { Badge, Card, type BadgeTone } from '@/components/ui';
import { OUTCOME_NAMES } from '@/lib/labels';
import { formatPhone } from '@/lib/phone-format';
import type { ConversationOutcome } from '@/generated/prisma/enums';
import { removeConversation } from '../contacts/actions';

const TONE: Record<ConversationOutcome, BadgeTone> = {
  ORDERED: 'ok', OPTED_OUT: 'danger', COMPLAINT: 'warn', INTERESTED: 'brass', ANSWERED: 'plain', NO_ACTION: 'plain',
};

type Row = {
  id: string;
  on: string;
  summary: string;
  outcome: ConversationOutcome;
  person: { id: string; name: string | null; phone: string };
  campaign: { id: string; name: string } | null;
  by: string | null;
};

export function ConversationList({ rows, mayDelete }: { rows: Row[]; mayDelete: boolean }) {
  return (
    <Card>
      <ul>
        {rows.map((row) => (
          <li key={row.id} className="border-b border-line p-4 last:border-b-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone={TONE[row.outcome]}>{OUTCOME_NAMES[row.outcome]}</Badge>
                <Link href={`/contacts/${row.person.id}`} className="font-medium underline decoration-line underline-offset-4 hover:decoration-ink">
                  {row.person.name ?? formatPhone(row.person.phone)}
                </Link>
                <span className="text-muted">{row.on}</span>
              </span>
              <span className="flex items-center gap-3">
                {row.campaign && (
                  <Link href={`/campaigns/${row.campaign.id}`} className="text-muted underline decoration-line underline-offset-4 hover:decoration-ink">
                    {row.campaign.name}
                  </Link>
                )}
                {mayDelete && (
                  <ActionButton
                    look="quiet"
                    action={() => removeConversation(row.id)}
                    confirm={{ title: 'Delete this conversation?', body: 'The note is removed for good.', button: 'Delete' }}
                  >
                    Delete
                  </ActionButton>
                )}
              </span>
            </div>
            <p className="mt-2 break-words whitespace-pre-wrap">{row.summary}</p>
            {row.by && <p className="mt-1.5 text-sm text-muted">Logged by {row.by}</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
