'use client';

import { ActionForm, SubmitButton, TextField } from '@/components/form';
import { renameProduct } from './actions';

export function RenameForm({ id, initial, onDone }: { id: string; initial: string; onDone: () => void }) {
  return (
    <ActionForm action={renameProduct.bind(null, id)} onDone={onDone} className="space-y-4">
      <TextField label="Name in messages" name="messageName" defaultValue={initial} maxLength={120} optional hint="Leave empty to use the normal product name." />
      <SubmitButton className="w-full" busy="Saving…">Save</SubmitButton>
    </ActionForm>
  );
}
