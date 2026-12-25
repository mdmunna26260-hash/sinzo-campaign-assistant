'use client';

import { ActionForm, SubmitButton } from '@/components/form';
import { startSync } from './actions';

/** The feed is off by default; this only appears when Settings turns it on. */
export function SyncForm({ onDone }: { onDone: () => void }) {
  return (
    <ActionForm action={startSync} onDone={onDone} className="space-y-4">
      <p>Pulls the product feed in the background. Your admin-panel imports are not affected.</p>
      <SubmitButton className="w-full" busy="Starting…">Start the update</SubmitButton>
    </ActionForm>
  );
}
