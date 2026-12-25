'use client';

import Link from 'next/link';
import { ActionButton, useRun } from '@/components/actions';
import { Button, buttonClass } from '@/components/ui';
import type { SendMode } from '@/lib/message-checks';
import { duplicate, move, removeDraft, rewrite, start } from '../actions';

type Status = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';

export function DetailActions({ id, status, mode, unsent }: { id: string; status: Status; mode: SendMode; unsent: number }) {
  return (
    <>
      {status === 'DRAFT' && (
        <>
          <ActionButton
            action={() => start(id)}
            confirm={{
              title: 'Make the send list?',
              body: 'Each person who may get a message gets their own finished text. Nothing is sent — you do that in WhatsApp.',
              button: 'Make the list',
            }}
          >
            Start
          </ActionButton>
          <Link href={`/campaigns/${id}/edit`} className={buttonClass()}>Edit</Link>
          <ActionButton
            look="danger"
            action={() => removeDraft(id)}
            confirm={{ title: 'Delete this draft?', body: 'The draft goes for good. Nothing has been sent from it.', button: 'Delete' }}
          >
            Delete
          </ActionButton>
        </>
      )}
      {(status === 'ACTIVE' || status === 'PAUSED') && (
        <>
          <ActionButton action={() => move(id, status === 'ACTIVE' ? 'pause' : 'resume')}>
            {status === 'ACTIVE' ? 'Pause' : 'Resume'}
          </ActionButton>
          <ActionButton
            action={() => move(id, 'finish')}
            confirm={{
              title: 'Mark this campaign as finished?',
              body: unsent > 0
                ? `${unsent} ${unsent === 1 ? 'message has' : 'messages have'} not been sent. They will stay unsent, and no new sends can be recorded.`
                : 'No messages are waiting. This closes the campaign.',
              button: 'Finish',
            }}
          >
            Finish
          </ActionButton>
          <ActionButton
            look="danger"
            action={() => move(id, 'cancel')}
            confirm={{
              title: 'Cancel this campaign?',
              body: 'It stops appearing as open. Messages already sent stay in the counts, and no new sends can be recorded.',
              button: 'Cancel campaign',
            }}
          >
            Cancel
          </ActionButton>
        </>
      )}
      <ActionButton action={() => duplicate(id)}>Duplicate</ActionButton>
      {mode === 'BROADCAST' && status !== 'DRAFT' && (
        <a href={`/download/campaigns/${id}/lists`} className={buttonClass()}>Worksheet</a>
      )}
    </>
  );
}

export function RewriteButton({ id }: { id: string }) {
  const { pending, run } = useRun();
  return (
    <Button disabled={pending} onClick={() => run(() => rewrite(id))}>
      {pending ? 'Rewriting…' : 'Rewrite unsent messages'}
    </Button>
  );
}
