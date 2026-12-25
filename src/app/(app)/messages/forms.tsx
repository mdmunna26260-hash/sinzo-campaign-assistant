'use client';

import { ActionForm, AreaField, SelectField, SubmitButton, TextField } from '@/components/form';
import { CATEGORY_NAMES, TOPIC_NAMES } from '@/lib/labels';
import { saveQuickReply, saveTemplate } from './actions';

export function TemplateForm({ id, initial, onDone }: { id?: string; initial?: { name: string; category: string; body: string }; onDone: () => void }) {
  return (
    <ActionForm action={saveTemplate.bind(null, id ?? null)} onDone={onDone} className="space-y-4">
      <TextField label="Name" name="name" defaultValue={initial?.name ?? ''} maxLength={80} required placeholder="Eid greeting" />
      <SelectField label="Kind" name="category" defaultValue={initial?.category ?? 'GREETING'}>
        {Object.entries(CATEGORY_NAMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </SelectField>
      <AreaField label="Message" name="body" rows={6} defaultValue={initial?.body ?? ''} required hint={'Variables: {name} {product_name} {price} {product_link}'} />
      <SubmitButton className="w-full" busy="Saving…">Save template</SubmitButton>
    </ActionForm>
  );
}

export function ReplyForm({ id, initial, onDone }: { id?: string; initial?: { shortcut: string; topic: string; body: string }; onDone: () => void }) {
  return (
    <ActionForm action={saveQuickReply.bind(null, id ?? null)} onDone={onDone} className="space-y-4">
      <TextField label="Shortcut" name="shortcut" defaultValue={initial?.shortcut ?? ''} maxLength={24} required placeholder="price" hint="Up to 24 letters, digits or dashes. You type / in front of it." />
      <SelectField label="Topic" name="topic" defaultValue={initial?.topic ?? 'PRICE'}>
        {Object.entries(TOPIC_NAMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </SelectField>
      <AreaField label="Text" name="body" rows={4} defaultValue={initial?.body ?? ''} required hint={'Variables: {name} {product_name} {price} {product_link} {stock}'} />
      <SubmitButton className="w-full" busy="Saving…">Save quick reply</SubmitButton>
    </ActionForm>
  );
}
