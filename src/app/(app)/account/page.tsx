import type { Metadata } from 'next';
import { ActionButton } from '@/components/actions';
import { ActionForm, SubmitButton, TextField } from '@/components/form';
import { Badge, Card, PageHeader, Section } from '@/components/ui';
import { formatMoment } from '@/lib/dates';
import { requireUser } from '@/server/guard';
import { getSettings } from '@/server/settings';
import { listMySessions } from '@/server/session';
import { changeMyPassword, signOutOthers } from './actions';

export const metadata: Metadata = { title: 'Your account' };

const ROLES: Record<string, string> = { ADMIN: 'Admin', MANAGER: 'Manager', STAFF: 'Staff' };

/** A short readable name from the browser's user agent. */
function deviceOf(agent: string | null): string {
  if (!agent) return 'Unknown device';
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'Browser';
  const os = /Windows/.test(agent) ? 'Windows' : /Android/.test(agent) ? 'Android' : /iPhone|iPad/.test(agent) ? 'iPhone or iPad' : /Mac OS X/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

export default async function AccountPage() {
  const user = await requireUser();
  const [sessions, settings] = await Promise.all([listMySessions(user.id), getSettings()]);
  const tz = settings.timezone;

  return (
    <div className="max-w-3xl">
      <PageHeader title="Your account">{user.name} · {ROLES[user.role] ?? user.role}</PageHeader>

      <Section title="Password" className="mb-10">
        <Card className="p-4 md:p-5">
          <ActionForm action={changeMyPassword} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Current password" name="current" type="password" autoComplete="current-password" required />
              <TextField label="New password" name="next" type="password" autoComplete="new-password" required hint="At least 12 characters. A few unrelated words work well." />
            </div>
            <SubmitButton busy="Saving…">Change password</SubmitButton>
          </ActionForm>
        </Card>
      </Section>

      <Section title={`Signed-in devices (${sessions.length})`} about="Anyone with your password can sign in, so sign out devices you do not recognise." className="mb-10">
        <Card>
          <ul>
            {sessions.map((session, index) => (
              <li key={index} className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 last:border-b-0">
                <div>
                  <p className="font-medium">{deviceOf(session.userAgent)}</p>
                  <p className="text-sm text-muted">Last seen {formatMoment(session.lastSeenAt, tz)} · signed in {formatMoment(session.createdAt, tz)}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <div className="mt-3">
          <ActionButton
            action={signOutOthers}
            confirm={{ title: 'Sign out other devices?', body: 'Only this device stays signed in.', button: 'Sign them out' }}
          >
            Sign out other devices
          </ActionButton>
        </div>
      </Section>

      <Section title="Your role">
        <Card className="p-4">
          <p className="mb-2"><Badge tone="brass">{ROLES[user.role] ?? user.role}</Badge></p>
          <p className="text-muted">
            {user.role === 'ADMIN'
              ? 'You can do everything, including settings, people and taking numbers off the opt-out list.'
              : user.role === 'MANAGER'
                ? 'You can run campaigns, imports and exports. Settings and accounts are for admins.'
                : 'You can update campaign tasks, log conversations and add opt-outs. Deleting customers and changing consent are for managers.'}
          </p>
        </Card>
      </Section>
    </div>
  );
}
