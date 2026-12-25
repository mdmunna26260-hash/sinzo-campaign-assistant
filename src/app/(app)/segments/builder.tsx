'use client';

import { useRef, useState } from 'react';
import { ActionForm, SelectField, SubmitButton, TextField } from '@/components/form';
import { Badge, ButtonLink, Card, num } from '@/components/ui';
import { segmentRulesSchema, describeRules } from '@/lib/segment-rules';
import { count } from '@/lib/text';
import { previewSegment, saveSegmentForm } from './actions';

type Counts = { matched: number; eligible: number; noConsent: number; optedOut: number; inPhone: number; savedYes: number; savedNo: number; messagedRecently: number };

type Fields = {
  name: string;
  description: string;
  tagsAny: string;
  tagsAll: string;
  tagsNone: string;
  labels: string;
  consent: string;
  purchaseKind: string;
  purchaseDays: string;
  inPhone: string;
  savedOurNumber: string;
  addedWithinDays: string;
  quietDays: string;
};

const split = (value: string) => value.split(/[,;\n]/).map((part) => part.trim()).filter(Boolean).slice(0, 100);

function toRules(fields: Fields) {
  const days = Number(fields.purchaseDays);
  return segmentRulesSchema.parse({
    tagsAny: split(fields.tagsAny), tagsAll: split(fields.tagsAll), tagsNone: split(fields.tagsNone), labels: split(fields.labels),
    consent: fields.consent,
    purchase: fields.purchaseKind === 'any' || fields.purchaseKind === 'no_date'
      ? { kind: fields.purchaseKind }
      : { kind: fields.purchaseKind, days },
    inPhone: fields.inPhone,
    savedOurNumber: fields.savedOurNumber,
    addedWithinDays: fields.addedWithinDays ? Number(fields.addedWithinDays) : null,
    quietDays: fields.quietDays ? Number(fields.quietDays) : null,
  });
}

export function SegmentBuilder({ id, initial, initialCounts, tagHints, labelHints }: {
  id: string | null;
  initial: Fields;
  initialCounts: Counts;
  tagHints: string[];
  labelHints: string[];
}) {
  const [fields, setFields] = useState(initial);
  const [counts, setCounts] = useState(initialCounts);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const token = useRef(0);

  function patch(part: Partial<Fields>) {
    const next = { ...fields, ...part };
    setFields(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const mine = ++token.current;
      let rules: unknown;
      try { rules = toRules(next); } catch { return; }
      previewSegment(rules)
        .then((result) => { if (mine === token.current && result.ok && result.data) setCounts(result.data.counts); })
        .catch(() => {});
    }, 400);
  }

  let words: string[] = [];
  try { words = describeRules(toRules(fields)); } catch { words = ['Finish the rules to see them in words']; }

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <ActionForm action={saveSegmentForm.bind(null, id)} className="min-w-0 space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Name" name="name" value={fields.name} onChange={(event) => patch({ name: event.target.value })} maxLength={80} required placeholder="Baggy fit fans" />
          <TextField label="Description" name="description" value={fields.description} onChange={(event) => patch({ description: event.target.value })} optional maxLength={200} />
        </div>

        <fieldset>
          <legend className="mb-1.5 font-medium">Tags</legend>
          <div className="grid gap-4">
            <TextField label="Has any of these tags" name="tagsAny" value={fields.tagsAny} onChange={(event) => patch({ tagsAny: event.target.value })} optional placeholder="VIP, Dhaka" hint="Separate with commas" />
            <datalist id="hint-tags">{tagHints.map((tag) => <option key={tag} value={tag} />)}</datalist>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Must have all of these" name="tagsAll" value={fields.tagsAll} onChange={(event) => patch({ tagsAll: event.target.value })} optional list="hint-tags" placeholder="Baggy fit" />
              <TextField label="Must not have these" name="tagsNone" value={fields.tagsNone} onChange={(event) => patch({ tagsNone: event.target.value })} optional list="hint-tags" placeholder="Wholesale" />
            </div>
            <TextField label="Customer type" name="labels" value={fields.labels} onChange={(event) => patch({ labels: event.target.value })} optional list="hint-labels" placeholder="Retail" hint="Separate with commas" />
            <datalist id="hint-labels">{labelHints.map((label) => <option key={label} value={label} />)}</datalist>
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="Consent" name="consent" value={fields.consent} onChange={(event) => patch({ consent: event.target.value })} hint="Only people who agreed are ever messaged or exported.">
            <option value="agreed">Agreed</option>
            <option value="unknown">Consent not recorded</option>
            <option value="opted_out">Opted out</option>
            <option value="any">Any status</option>
          </SelectField>
          <div>
            <label htmlFor="purchaseKind" className="mb-1 block font-medium">Last purchase</label>
            <div className="flex gap-2">
              <select id="purchaseKind" name="purchaseKind" value={fields.purchaseKind} onChange={(event) => patch({ purchaseKind: event.target.value })} className="h-11 flex-1 rounded-control border border-edge bg-white px-3 md:h-10">
                <option value="any">Any time</option>
                <option value="within">Within</option>
                <option value="not_within">Not within</option>
                <option value="no_date">No purchase date</option>
              </select>
              {(fields.purchaseKind === 'within' || fields.purchaseKind === 'not_within') && (
                <input
                  name="purchaseDays" type="number" min={1} max={3650} value={fields.purchaseDays} onChange={(event) => patch({ purchaseDays: event.target.value })}
                  aria-label="Days" placeholder="90" className="h-11 w-28 rounded-control border border-edge bg-white px-3 md:h-10"
                />
              )}
              {(fields.purchaseKind === 'within' || fields.purchaseKind === 'not_within') && <span className="self-center text-muted">days</span>}
            </div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <SelectField label="In our phone" name="inPhone" value={fields.inPhone} onChange={(event) => patch({ inPhone: event.target.value })}>
            <option value="any">Anyone</option>
            <option value="yes">Saved in phone</option>
            <option value="no">Not in phone</option>
          </SelectField>
          <SelectField label="Saved our number" name="savedOurNumber" value={fields.savedOurNumber} onChange={(event) => patch({ savedOurNumber: event.target.value })}>
            <option value="any">Anyone</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
            <option value="unknown">Not known</option>
          </SelectField>
          <TextField label="Quiet for" name="quietDays" type="number" min={1} max={3650} optional value={fields.quietDays} onChange={(event) => patch({ quietDays: event.target.value })} hint="No campaign in N days" />
        </div>

        <TextField label="Added in the last" name="addedWithinDays" type="number" min={1} max={3650} optional value={fields.addedWithinDays} onChange={(event) => patch({ addedWithinDays: event.target.value })} hint="Days. Leave empty for any time." />

        <div className="flex flex-wrap gap-3 border-t border-line pt-4">
          <SubmitButton busy="Saving…">Save segment</SubmitButton>
          <ButtonLink href="/segments" look="secondary">Cancel</ButtonLink>
        </div>
      </ActionForm>

      <aside className="min-w-0 space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Card className="p-4">
          <h2 className="font-semibold">Who this matches</h2>
          <p className="mt-2">
            <span className="font-serif text-3xl leading-none tabular-nums">{num(counts.eligible)}</span>
            <span className="ml-2 text-muted">can get a message now</span>
          </p>
          <p className="mt-1 text-muted">{count(counts.matched, 'person', 'people')} match the rules in total</p>
          <ul className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
            <li className="flex justify-between gap-3"><span className="text-muted">Left out: consent not recorded</span><span className="tabular-nums">{num(counts.noConsent)}</span></li>
            <li className="flex justify-between gap-3"><span className="text-muted">Left out: opted out</span><span className="tabular-nums">{num(counts.optedOut)}</span></li>
            <li className="flex justify-between gap-3"><span className="text-muted">Saved in your phone</span><span className="tabular-nums">{num(counts.inPhone)}</span></li>
            <li className="flex justify-between gap-3"><span className="text-muted">Have saved your number</span><span className="tabular-nums">{num(counts.savedYes)}</span></li>
            <li className="flex justify-between gap-3"><span className="text-muted">Messaged in the last 7 days</span><span className="tabular-nums">{num(counts.messagedRecently)}</span></li>
          </ul>
        </Card>
        <Card className="p-4">
          <h2 className="font-semibold">In words</h2>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {words.map((word) => <li key={word}><Badge>{word}</Badge></li>)}
          </ul>
          <p className="mt-3 text-sm text-muted">Everyone here must also have agreed. A number on the opt-out list can never come back in.</p>
        </Card>
      </aside>
    </div>
  );
}
