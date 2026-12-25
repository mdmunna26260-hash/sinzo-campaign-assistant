import type { ConsentStatus } from '@/generated/prisma/enums';
import Link from 'next/link';
import { formatPhone } from '@/lib/phone-format';
import { Badge, type BadgeTone } from './ui';

const CONSENT: Record<ConsentStatus, { label: string; tone: BadgeTone }> = {
  OPTED_IN: { label: 'Agreed', tone: 'ok' },
  UNKNOWN: { label: 'Not recorded', tone: 'plain' },
  OPTED_OUT: { label: 'Opted out', tone: 'danger' },
};
export const ConsentBadge = ({ status }: { status: ConsentStatus }) => <Badge tone={CONSENT[status].tone}>{CONSENT[status].label}</Badge>;

/** Without a name, the number stands in for it. */
export const personName = (person: { name: string | null; phone: string }) => person.name ?? formatPhone(person.phone);

export function PersonLink({ person, className }: { person: { id: string; name: string | null; phone: string }; className?: string }) {
  return (
    <span className={className}>
      <Link href={`/contacts/${person.id}`} className="font-medium underline decoration-line underline-offset-4 hover:decoration-ink">{personName(person)}</Link>
      {person.name && <span className="block text-muted tabular-nums">{formatPhone(person.phone)}</span>}
    </span>
  );
}

/** Broadcasts and quick picking on the phone only work for saved contacts. */
export const NotInPhone = () => <Badge tone="warn">Not saved in your phone</Badge>;
