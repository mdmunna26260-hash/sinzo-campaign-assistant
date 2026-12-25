import { cellOf, type ContactField, type Mapping, type OptOutField } from './columns';
import { readConsent, soundsLikeNoConsent } from './consent';
import { detectDayOrder, parseDay, type Day, type DayOrder } from './dates';
import { findOptOutKeyword } from './opt-out-keywords';
import { normalizePhone } from './phone';
import { clean, cleanMultiline, mergeTags, parseTags } from './text';

export type ExistingContact = {
  id: string;
  phone: string;
  name: string | null;
  tags: string[];
  segmentLabel: string | null;
  consentStatus: 'UNKNOWN' | 'OPTED_IN' | 'OPTED_OUT';
  consentSource: string | null;
  consentDate: Day | null;
  notes: string | null;
  lastPurchaseOn: Day | null;
  inPhone: boolean;
};

export type ContactImportOptions = {
  defaultCountry: string;
  demoData?: boolean;
  includeForeign: boolean;
  /** What to do when a customer is already here. */
  existing: 'fill' | 'overwrite' | 'skip';
  addTags: string[];
  /** The file is an export of the business phone's address book. */
  savedInPhone: boolean;
  /** Applies to rows without their own consent columns. Null leaves them as "not recorded". */
  consent: { source: string; date: Day; evidence: string | null } | null;
  today: Day;
};

export type RowOutcome = 'create' | 'update' | 'unchanged' | 'duplicate' | 'foreign' | 'invalid';
export type RowConsent = 'agreed' | 'opted_out' | 'unknown';

export type ContactValues = {
  name: string | null;
  tags: string[];
  segmentLabel: string | null;
  notes: string | null;
  lastPurchaseOn: Day | null;
  inPhone: boolean;
};

export type PlannedContact = {
  /** Row number as shown in the spreadsheet, counting the header as row 1. */
  row: number;
  outcome: RowOutcome;
  rawPhone: string;
  phone: string | null;
  contactId: string | null;
  values: ContactValues;
  /** What the customer's status will be after the import. */
  consent: RowConsent;
  /** A consent record to add to the history, if this row brings a new one. */
  newConsent: { source: string; date: Day; evidence: string | null } | null;
  /** The row asks to stop messages and the number is not on the opt-out list yet. */
  newOptOut: boolean;
  notes: string[];
};

export type ImportTotals = Record<RowOutcome, number> & {
  agreed: number;
  consentMissing: number;
  optedOut: number;
};

type Parsed = {
  row: number;
  rawPhone: string;
  phone: string | null;
  foreign: boolean;
  problem: string | null;
  cells: readonly string[];
};

function columnValues(rows: readonly (readonly string[])[], column: number | null): string[] {
  return column === null ? [] : rows.map((row) => cellOf(row, column));
}

/**
 * Decides what each row would do, without touching the database. The preview
 * and the real import both run this, so what is shown is what happens.
 */
export function planContactImport(
  rows: readonly (readonly string[])[],
  mapping: Mapping<ContactField>,
  options: ContactImportOptions,
  existing: ReadonlyMap<string, ExistingContact>,
  suppressed: ReadonlySet<string>,
  rowNumbers?: readonly number[],
): PlannedContact[] {
  const orders = {
    consent: detectDayOrder(columnValues(rows, mapping.consentDate)),
    purchase: detectDayOrder(columnValues(rows, mapping.lastPurchaseOn)),
  };

  const parsed: Parsed[] = rows.map((cells, index) => {
    const rawPhone = cellOf(cells, mapping.phone);
    const phone = normalizePhone(rawPhone, options);
    return {
      row: rowNumbers?.[index] ?? index + 2,
      rawPhone,
      phone: phone.ok ? phone.e164 : null,
      foreign: phone.ok && phone.foreign,
      problem: phone.ok ? null : phone.message,
      cells,
    };
  });

  // If any row says a number opted out, that wins over every other row for it.
  const optOutsInFile = new Set(
    parsed.flatMap(({ phone, cells }) =>
      phone && readConsent(cellOf(cells, mapping.consentStatus)) === 'opted_out' ? [phone] : [],
    ),
  );

  const firstSeen = new Map<string, number>();
  return parsed.map((item) => {
    const base: PlannedContact = {
      row: item.row,
      outcome: 'invalid',
      rawPhone: item.rawPhone,
      phone: item.phone,
      contactId: null,
      values: readValues(item.cells, mapping, options, orders.purchase),
      consent: 'unknown',
      newConsent: null,
      newOptOut: false,
      notes: [],
    };
    if (!item.phone) return { ...base, notes: [item.problem ?? 'Not a valid phone number'] };

    const earlier = firstSeen.get(item.phone);
    if (earlier !== undefined) return { ...base, outcome: 'duplicate', notes: [`Same number as row ${earlier}`] };
    firstSeen.set(item.phone, item.row);

    const current = existing.get(item.phone) ?? null;
    if (item.foreign && !options.includeForeign && !current) {
      return { ...base, outcome: 'foreign', notes: ['Number from another country'] };
    }

    const consent = readRowConsent(item, mapping, options, orders.consent, current, {
      onList: suppressed.has(item.phone) || current?.consentStatus === 'OPTED_OUT',
      saysStop: optOutsInFile.has(item.phone),
    });

    if (!current) {
      return { ...base, ...consent, outcome: 'create' };
    }

    const { values, changed } = mergeValues(current, base.values, options.existing);
    const touches = consent.newConsent !== null || consent.newOptOut;
    return {
      ...base,
      ...consent,
      contactId: current.id,
      values,
      outcome: changed || touches ? 'update' : 'unchanged',
    };
  });
}

function readValues(
  cells: readonly string[],
  mapping: Mapping<ContactField>,
  options: ContactImportOptions,
  order: DayOrder,
): ContactValues {
  const name = clean([cellOf(cells, mapping.name), cellOf(cells, mapping.lastName)].filter(Boolean).join(' '));
  const purchase = parseDay(cellOf(cells, mapping.lastPurchaseOn), order);
  return {
    // A phone number in the name column is not a name.
    name: name && /\p{L}/u.test(name) ? name.slice(0, 120) : null,
    tags: mergeTags(parseTags(cellOf(cells, mapping.tags)), options.addTags),
    segmentLabel: clean(cellOf(cells, mapping.segmentLabel))?.slice(0, 60) ?? null,
    notes: cleanMultiline(cellOf(cells, mapping.notes))?.slice(0, 2000) ?? null,
    lastPurchaseOn: purchase && purchase <= options.today ? purchase : null,
    inPhone: options.savedInPhone,
  };
}

function readRowConsent(
  item: Parsed,
  mapping: Mapping<ContactField>,
  options: ContactImportOptions,
  order: DayOrder,
  current: ExistingContact | null,
  optOut: { onList: boolean; saysStop: boolean },
): Pick<PlannedContact, 'consent' | 'newConsent' | 'newOptOut' | 'notes'> {
  if (optOut.onList) {
    return { consent: 'opted_out', newConsent: null, newOptOut: false, notes: ['On your opt-out list, so they stay opted out'] };
  }
  if (optOut.saysStop) {
    return { consent: 'opted_out', newConsent: null, newOptOut: true, notes: ['Will be added to your opt-out list'] };
  }

  const kept: RowConsent = current?.consentStatus === 'OPTED_IN' ? 'agreed' : 'unknown';
  const written = cellOf(item.cells, mapping.consentStatus);
  const said = written ? readConsent(written) : options.consent ? 'agreed' : 'unknown';
  if (said !== 'agreed') return { consent: kept, newConsent: null, newOptOut: false, notes: [] };

  const source = clean(cellOf(item.cells, mapping.consentSource)) ?? options.consent?.source ?? null;
  const rawDate = cellOf(item.cells, mapping.consentDate);
  const ownDate = parseDay(rawDate, order);
  const date = ownDate ?? (rawDate ? null : (options.consent?.date ?? null));

  const problem = () => {
    if (!source) return 'Says yes, but not where they agreed';
    if (soundsLikeNoConsent(source)) return `"${source.slice(0, 40)}" does not show they agreed`;
    if (rawDate && !ownDate) return `Could not read the date "${rawDate.slice(0, 30)}"`;
    if (!date) return 'Says yes, but not when they agreed';
    return date > options.today ? 'The date they agreed is in the future' : null;
  };
  const found = problem();
  if (found || !source || !date) {
    return { consent: kept, newConsent: null, newOptOut: false, notes: [`${found}. Consent not recorded`] };
  }

  // Someone who already agreed only gets a new record when it is more recent.
  const isNews = kept !== 'agreed' || !current?.consentDate || date > current.consentDate;
  return {
    consent: 'agreed',
    newConsent: isNews
      ? { source: source.slice(0, 120), date, evidence: written ? `Import, row ${item.row}` : (options.consent?.evidence ?? null) }
      : null,
    newOptOut: false,
    notes: [],
  };
}

function mergeValues(
  current: ExistingContact,
  incoming: ContactValues,
  mode: ContactImportOptions['existing'],
): { values: ContactValues; changed: boolean } {
  const kept: ContactValues = {
    name: current.name,
    tags: current.tags,
    segmentLabel: current.segmentLabel,
    notes: current.notes,
    lastPurchaseOn: current.lastPurchaseOn,
    inPhone: current.inPhone,
  };
  // Being in the phone's address book is a fact about the file, not a detail to protect.
  const values: ContactValues = { ...kept, inPhone: current.inPhone || incoming.inPhone };

  if (mode !== 'skip') {
    const pick = <T>(now: T | null, next: T | null) => (mode === 'overwrite' ? (next ?? now) : (now ?? next));
    values.name = pick(current.name, incoming.name);
    values.segmentLabel = pick(current.segmentLabel, incoming.segmentLabel);
    values.notes = pick(current.notes, incoming.notes);
    values.tags = mergeTags(current.tags, incoming.tags);
    values.lastPurchaseOn =
      !current.lastPurchaseOn || (incoming.lastPurchaseOn && incoming.lastPurchaseOn > current.lastPurchaseOn)
        ? incoming.lastPurchaseOn
        : current.lastPurchaseOn;
  }
  return { values, changed: JSON.stringify(values) !== JSON.stringify(kept) };
}

export function countPlan(plan: readonly PlannedContact[]): ImportTotals {
  const totals: ImportTotals = {
    create: 0, update: 0, unchanged: 0, duplicate: 0, foreign: 0, invalid: 0,
    agreed: 0, consentMissing: 0, optedOut: 0,
  };
  for (const row of plan) {
    totals[row.outcome] += 1;
    if (row.outcome === 'duplicate' || row.outcome === 'invalid' || row.outcome === 'foreign') continue;
    if (row.consent === 'agreed') totals.agreed += 1;
    if (row.consent === 'unknown') totals.consentMissing += 1;
    if (row.consent === 'opted_out') totals.optedOut += 1;
  }
  return totals;
}

// ------------------------------------------------------------ opt-out files ---

export type PlannedOptOut = {
  row: number;
  outcome: 'add' | 'already' | 'duplicate' | 'invalid';
  rawPhone: string;
  phone: string | null;
  keyword: string | null;
  date: Day;
  note: string | null;
  notes: string[];
};

/** Every readable number in an opt-out file is opted out, whatever the message says. */
export function planOptOutImport(
  rows: readonly (readonly string[])[],
  mapping: Mapping<OptOutField>,
  options: { defaultCountry: string; demoData?: boolean; today: Day; keywords: readonly string[] },
  suppressed: ReadonlySet<string>,
  rowNumbers?: readonly number[],
): PlannedOptOut[] {
  const order = detectDayOrder(columnValues(rows, mapping.date));
  const seen = new Map<string, number>();
  return rows.map((cells, index) => {
    const row = rowNumbers?.[index] ?? index + 2;
    const rawPhone = cellOf(cells, mapping.phone);
    const result = normalizePhone(rawPhone, options);
    const date = parseDay(cellOf(cells, mapping.date), order);
    const base = {
      row,
      rawPhone,
      phone: result.ok ? result.e164 : null,
      keyword: findOptOutKeyword(cellOf(cells, mapping.message), options.keywords),
      date: date && date <= options.today ? date : options.today,
      note: cleanMultiline(cellOf(cells, mapping.notes))?.slice(0, 500) ?? null,
    };
    if (!result.ok) return { ...base, outcome: 'invalid', notes: [result.message] };
    const earlier = seen.get(result.e164);
    if (earlier !== undefined) return { ...base, outcome: 'duplicate', notes: [`Same number as row ${earlier}`] };
    seen.set(result.e164, row);
    if (suppressed.has(result.e164)) return { ...base, outcome: 'already', notes: ['Already on your opt-out list'] };
    return { ...base, outcome: 'add', notes: [] };
  });
}
