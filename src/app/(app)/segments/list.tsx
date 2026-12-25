'use client';

import Link from 'next/link';
import { ActionButton } from '@/components/actions';
import { Badge, Card, num } from '@/components/ui';
import { count } from '@/lib/text';
import { removeSegment } from './actions';

type Row = {
  id: string;
  name: string;
  description: string | null;
  words: string[];
  eligible: number;
  matched: number;
  noConsent: number;
  optedOut: number;
  inPhone: number;
};

const FORMATS = [
  { format: 'vcard', label: 'vCard (.vcf)' },
  { format: 'google', label: 'Google Contacts CSV' },
  { format: 'numbers', label: 'Plain numbers' },
  { format: 'worksheet', label: 'Broadcast worksheet' },
] as const;

export function SegmentList({ rows, mayManage, mayExport }: { rows: Row[]; mayManage: boolean; mayExport: boolean }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {rows.map((row) => {
        const leftOut = row.matched - row.eligible;
        return (
          <Card key={row.id} className="flex flex-col p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-medium break-words">{row.name}</h2>
                {row.description && <p className="mt-0.5 text-muted">{row.description}</p>}
              </div>
              <span className="shrink-0 text-right">
                <span className="block font-serif text-2xl leading-none tabular-nums">{num(row.eligible)}</span>
                <span className="text-sm text-muted">can get it</span>
              </span>
            </div>
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {row.words.map((word) => <li key={word}><Badge>{word}</Badge></li>)}
            </ul>
            <p className="mt-3 text-sm text-muted">
              {count(row.matched, 'person', 'people')} match · {row.inPhone} in your phone
              {leftOut > 0 && ` · ${leftOut} left out (${row.noConsent} without consent, ${row.optedOut} opted out)`}
            </p>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
              {mayManage && <Link href={`/segments/${row.id}/edit`} className="inline-flex min-h-11 items-center justify-center rounded-control border border-edge bg-white px-4 text-base font-medium md:min-h-10">Edit</Link>}
              {mayExport && (
                <details className="group relative">
                  <summary className="inline-flex min-h-11 cursor-pointer list-none items-center justify-center rounded-control border border-edge bg-white px-4 text-base font-medium md:min-h-10">
                    Export
                  </summary>
                  <div className="absolute right-0 z-20 mt-1 w-64 rounded-card border border-line bg-white p-1 shadow-lg">
                    {FORMATS.map(({ format, label }) => (
                      <a key={format} href={`/download/segments/${row.id}?format=${format}`} className="block rounded-control px-3 py-2.5 text-sm hover:bg-sunk">
                        {label}
                      </a>
                    ))}
                    <a href={`/download/segments/${row.id}?format=numbers&onlyUnsaved=1`} className="block rounded-control px-3 py-2.5 text-sm hover:bg-sunk">
                      Numbers not in your phone yet
                    </a>
                  </div>
                </details>
              )}
              <Link href={`/campaigns/new`} className="inline-flex min-h-11 items-center justify-center rounded-control border border-edge bg-white px-4 text-base font-medium md:min-h-10">
                New campaign
              </Link>
              {mayManage && (
                <ActionButton
                  look="danger"
                  action={() => removeSegment(row.id)}
                  confirm={{
                    title: 'Delete this segment?',
                    body: 'Campaigns that used it keep working; their send lists were already made.',
                    button: 'Delete',
                  }}
                >
                  Delete
                </ActionButton>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
