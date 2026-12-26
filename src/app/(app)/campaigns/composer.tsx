'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { ActionForm, AreaField, SelectField, SubmitButton, TextField, controlClass } from '@/components/form';
import { Badge, Bubble, ButtonLink, Card, cx } from '@/components/ui';
import { CATEGORY_NAMES } from '@/lib/labels';
import { countCharacters, renderMessage, type MessageProduct } from '@/lib/message';
import { LONG_MESSAGE, checkMessage, type SendMode } from '@/lib/message-checks';
import { formatPrice } from '@/lib/money';
import { formatPhone } from '@/lib/phone-format';
import { count } from '@/lib/text';
import { previewAudience, saveCampaignForm } from './actions';

type Audience = { people: { name: string | null; phone: string }[]; eligible: number; messagedRecently: number } | null;
type Product = MessageProduct & { id: string; daysSinceUpdate: number };

export type ComposerProps = {
  id: string | null;
  initial: {
    name: string;
    segmentId: string;
    templateId: string | null;
    mode: SendMode;
    messageBody: string;
    messageBodyB?: string | null;
    productIds: string[];
    mediaUrls: string[];
    plannedOn: string;
    ownerId: string;
    followUpDays: number | null;
    notes: string;
  };
  segments: { id: string; name: string }[];
  templates: { id: string; name: string; category: keyof typeof CATEGORY_NAMES; body: string }[];
  products: Product[];
  users: { id: string; name: string }[];
  initialAudience: Audience;
  config: { nameFallback: string; staleAfterDays: number; optOutKeywords: string[]; listSize: number };
  /** Auto-send needs an account; `linked` says which one is connected right now. */
  auto: { available: boolean; linked: string | null };
};

export function Composer({ id, initial, segments, templates, products, users, initialAudience, config, auto }: ComposerProps) {
  const [body, setBody] = useState(initial.messageBody);
  const [mode, setMode] = useState(initial.mode);
  const [segmentId, setSegmentId] = useState(initial.segmentId);
  const [templateId, setTemplateId] = useState(initial.templateId ?? '');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(initial.productIds));
  const [mediaUrlsStr, setMediaUrlsStr] = useState((initial.mediaUrls || []).join(', '));
  const [audience, setAudience] = useState<Audience>(initialAudience);
  const [pending, setPending] = useState(false);

  // The samples follow the text as it is typed; only the segment needs the server.
  const previewToken = useRef(0);
  function pickSegment(value: string) {
    setSegmentId(value);
    if (!value) {
      setAudience(null);
      return;
    }
    const mine = ++previewToken.current;
    setPending(true);
    previewAudience(value)
      .then((result) => { if (mine === previewToken.current && result.ok && result.data) setAudience(result.data); })
      .finally(() => { if (mine === previewToken.current) setPending(false); });
  }

  const chosen = products.filter((product) => picked.has(product.id));
  const checks = checkMessage({
    body, mode, products: chosen,
    staleAfterDays: config.staleAfterDays, optOutKeywords: config.optOutKeywords, listSize: config.listSize,
    audience: { eligible: audience?.eligible ?? 0, messagedRecently: audience?.messagedRecently ?? 0 },
  });
  const errors = checks.filter((check) => check.level === 'error');
  const warnings = checks.filter((check) => check.level === 'warning');
  const characters = countCharacters(body);

  const samples = (audience?.people ?? []).map((person) => ({
    ...person,
    ...renderMessage(body, { name: mode === 'BROADCAST' ? null : person.name, nameFallback: config.nameFallback, products: chosen }),
  }));

  function toggleProduct(id: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(id) && next.size < 5) next.add(id);
      return next;
    });
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <ActionForm action={saveCampaignForm.bind(null, id)} className="min-w-0 space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Name" name="name" defaultValue={initial.name} maxLength={100} placeholder="Eid offer on jeans" required />
          <TextField label="Planned for" name="plannedOn" type="date" defaultValue={initial.plannedOn} required />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Who gets it" name="segmentId" value={segmentId} required
            onChange={(event) => pickSegment(event.target.value)}
            hint={audience ? `${count(audience.eligible, 'person', 'people')} would get it right now` : 'Pick a segment to see who qualifies'}
          >
            <option value="">Pick a segment</option>
            {segments.map((segment) => <option key={segment.id} value={segment.id}>{segment.name}</option>)}
          </SelectField>
          <SelectField label="In charge" name="ownerId" defaultValue={initial.ownerId} required>
            {users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
          </SelectField>
        </div>

        <fieldset>
          <legend className="mb-1.5 font-medium">How it is sent</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <ModeCard
              value="ONE_BY_ONE" mode={mode} onPick={setMode}
              title="One by one"
              note={'Each person gets their own text, so {name} works. Reminders after sending are possible.'}
            />
            <ModeCard
              value="BROADCAST" mode={mode} onPick={setMode}
              title="Broadcast list"
              note="One identical text for everyone, sent as broadcast lists from the phone. No {name}."
            />
            {auto.available ? (
              <ModeCard
                value="AUTO" mode={mode} onPick={setMode}
                title="Auto-send from a linked account"
                note={auto.linked
                  ? `This app sends each person their own message from ${auto.linked}, slowly, and reports sent, delivered and failed. Nobody taps anything.`
                  : 'An account is linked but not connected right now. Messages wait until it is back.'}
              />
            ) : (
              <p className="rounded-card border border-dashed border-line p-3 text-sm text-muted">
                Auto-send needs a WhatsApp account. <Link href="/whatsapp" className="underline decoration-line underline-offset-4 hover:decoration-ink">Link one</Link> and it appears here.
              </p>
            )}
          </div>
        </fieldset>

        <div>
          <label htmlFor="template" className="mb-1 block font-medium">Start from a template</label>
          <select
            id="template"
            className={controlClass + ' h-11 md:h-10'}
            value={templateId}
            onChange={(event) => {
              const chosenTemplate = templates.find((item) => item.id === event.target.value);
              setTemplateId(event.target.value);
              if (chosenTemplate) setBody(chosenTemplate.body);
            }}
          >
            <option value="">Write freely</option>
            {templates.map((template) => <option key={template.id} value={template.id}>[{CATEGORY_NAMES[template.category]}] {template.name}</option>)}
          </select>
        </div>

        <div>
          <label htmlFor="messageBody" className="mb-1 block font-medium">Message</label>
          <textarea
            id="messageBody"
            name="messageBody"
            rows={8}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            className="w-full rounded-control border border-edge bg-white px-3 py-2"
            aria-describedby="message-hint"
          />
          <p id="message-hint" className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted">
            <span className={cx(characters > LONG_MESSAGE && 'text-warn')}>{characters.toLocaleString('en-US')} characters</span>
            <span>Variables: {'{name}'} {'{product_name}'} {'{price}'} {'{product_link}'}</span>
          </p>
        </div>

        <fieldset>
          <legend className="mb-1.5 font-medium">Products in the message <span className="font-normal text-muted">(up to 5)</span></legend>
          {products.length === 0 ? (
            <p className="text-muted">No products yet. <Link href="/products" className="underline decoration-line underline-offset-4">Import them</Link> and come back.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {products.map((product) => {
                const on = picked.has(product.id);
                const full = !on && picked.size >= 5;
                return (
                  <label
                    key={product.id}
                    className={cx(
                      'flex cursor-pointer items-start gap-2.5 rounded-card border p-3',
                      on ? 'border-ink bg-brass-soft' : 'border-line bg-white hover:border-edge',
                      full && 'cursor-not-allowed opacity-50',
                    )}
                  >
                    <input type="checkbox" name="productIds" value={product.id} checked={on} disabled={full} onChange={() => toggleProduct(product.id)} className="mt-1" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium break-words">{product.name}</span>
                      <span className="block text-sm text-muted">
                        {formatPrice(product.price, product.currency) || 'No price'}
                        {product.availability === 'OUT_OF_STOCK' && ' · Sold out'}
                        {product.availability === 'PREORDER' && ' · Pre-order'}
                        {product.daysSinceUpdate > config.staleAfterDays && ` · Updated ${count(product.daysSinceUpdate, 'day')} ago`}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>

        {mode === 'ONE_BY_ONE' && (
          <TextField
            label="Follow up after" name="followUpDays" type="number" min={1} max={60} optional
            defaultValue={initial.followUpDays ?? ''} placeholder="3"
            hint="Days after a recorded send until a reminder appears. Leave empty for none."
          />
        )}

        <AreaField label="Notes" name="notes" optional defaultValue={initial.notes} rows={2} maxLength={2000} />

        <div className="flex flex-wrap gap-3 border-t border-line pt-4">
          <SubmitButton busy="Saving…">Save draft</SubmitButton>
          <ButtonLink href={id ? `/campaigns/${id}` : '/campaigns'} look="secondary">Cancel</ButtonLink>
          <span className="self-center text-muted">
            {mode === 'AUTO' ? 'Saving sends nothing. The worker starts after you press Start.' : 'Nothing is sent from here.'}
          </span>
        </div>
      </ActionForm>

      <aside className="min-w-0 space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Card className="p-4">
          <h2 className="font-semibold">Before you start</h2>
          <p className="mt-1 text-muted">
            {audience
              ? `${count(audience.eligible, 'person', 'people')} would get this message now${audience.messagedRecently ? `, ${audience.messagedRecently} of them in the last 7 days` : ''}`
              : 'Pick a segment to see who qualifies.'}
            {pending && ' Checking…'}
          </p>
          {errors.length + warnings.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {errors.map((check) => <li key={check.id} className="text-danger">{check.text}</li>)}
              {warnings.map((check) => <li key={check.id} className="text-warn">{check.text}</li>)}
            </ul>
          )}
          {errors.length === 0 && warnings.length === 0 && body.trim() !== '' && (
            <p className="mt-3 text-ok">No problems found.</p>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="font-semibold">Preview {mode === 'BROADCAST' ? '(the text everyone gets)' : 'for 3 people'}</h2>
          {samples.length === 0 ? (
            <p className="mt-2 text-muted">{audience === null ? 'Choose a segment.' : 'Nobody qualifies right now, so there is nobody to preview for.'}</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {samples.map((sample, index) => (
                <li key={`${sample.phone}-${index}`}>
                  <p className="mb-1 flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">{sample.name ?? 'No name'}</span>
                    <span className="text-muted tabular-nums">{formatPhone(sample.phone)}</span>
                    {sample.missing.length > 0 && <Badge tone="warn">Missing {sample.missing.join(' ')}</Badge>}
                  </p>
                  <Bubble>{sample.text}</Bubble>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 border-t border-line pt-3 text-sm text-muted">
            {mode === 'AUTO'
              ? 'This is the text the linked account sends to each person, one at a time.'
              : 'This is what the copy button will produce. WhatsApp is never contacted from here.'}
          </p>
        </Card>
      </aside>
    </div>
  );
}

function ModeCard({ value, mode, onPick, title, note }: { value: SendMode; mode: SendMode; onPick: (value: SendMode) => void; title: string; note: string }) {
  const active = mode === value;
  return (
    <label className={cx('flex cursor-pointer gap-3 rounded-card border p-3', active ? 'border-ink bg-brass-soft' : 'border-line bg-white hover:border-edge')}>
      <input type="radio" name="mode" value={value} checked={active} onChange={() => onPick(value)} className="mt-1" />
      <span className="min-w-0">
        <span className="block font-medium">{title}</span>
        <span className="mt-0.5 block text-sm text-muted">{note}</span>
      </span>
    </label>
  );
}
