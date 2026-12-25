import QRCode from 'qrcode';
import { ActionForm, SubmitButton, TextField } from '@/components/form';
import { Badge, Card, Empty, PageHeader, type BadgeTone } from '@/components/ui';
import { db } from '@/server/db';
import { connectAccount, reconnectAccount, removeAccount } from './actions';
import { Poll } from './poll';

const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  WAITING: { label: 'Waiting for the scan', tone: 'warn' },
  LINKED: { label: 'Linked', tone: 'ok' },
  OFFLINE: { label: 'Offline', tone: 'danger' },
};

const stamp = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

export default async function WhatsAppPage() {
  const accounts = await db.whatsAppAccount.findMany({ orderBy: { createdAt: 'asc' } });
  const waiting = accounts.some((account) => account.status === 'WAITING');
  // Draw each code once, before the JSX, so the render below stays synchronous.
  const rows = await Promise.all(
    accounts.map(async (account) => ({
      ...account,
      qrSvg: account.qr
        ? await QRCode.toString(account.qr, { type: 'svg', margin: 1, width: 208 })
        : null,
    })),
  );

  return (
    <div className="space-y-6">
      <PageHeader title="WhatsApp accounts">
        <p className="text-sm text-ink-soft">
          Link a phone by scanning a QR code: open WhatsApp on the phone, then Linked devices → Link a device.
          Linked accounts send AUTO campaigns and report sent, delivered and failed. This is unofficial automation
          and WhatsApp can block an account for it — only message people who agreed, and keep the pace slow.
          The keys stay on the server; removing an account here deletes them.
        </p>
      </PageHeader>

      <Poll waiting={waiting} />

      <Card className="space-y-3">
        <h2 className="font-medium">Link another account</h2>
        <ActionForm action={connectAccount} className="flex flex-wrap items-end gap-3">
          <TextField
            label="Name this account"
            name="label"
            placeholder="Main shop number"
            optional
            className="max-w-xs"
          />
          <SubmitButton busy="Creating the code…">Connect an account</SubmitButton>
        </ActionForm>
      </Card>

      {accounts.length === 0 ? (
        <Empty title="No account linked yet">
          Connect your main shop number first. The code appears here within a few seconds.
        </Empty>
      ) : (
        <ul className="space-y-4">
          {rows.map((account) => {
            const status = STATUS[account.status] ?? { label: 'Offline', tone: 'danger' as const };
            return (
              <li key={account.id}>
                <Card className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {account.label}
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </p>
                      <p className="text-sm text-ink-soft">
                        {account.phone ? `+${account.phone}` : 'The number appears after the scan'}
                        {' · last seen '}
                        {account.lastSeenAt ? stamp(account.lastSeenAt) : 'never'}
                      </p>
                      {account.status === 'OFFLINE' && (
                        <p className="text-sm text-ink-soft">
                          The phone may have unlinked this device. Try reconnecting, or remove it and scan again.
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      {account.status === 'OFFLINE' && (
                        <ActionForm action={reconnectAccount.bind(null, account.id)}>
                          <SubmitButton look="secondary" busy="Reconnecting…">
                            Reconnect
                          </SubmitButton>
                        </ActionForm>
                      )}
                      <ActionForm action={removeAccount.bind(null, account.id)}>
                        <SubmitButton look="secondary" busy="Removing…">
                          Remove
                        </SubmitButton>
                      </ActionForm>
                    </div>
                  </div>

                  {account.status === 'WAITING' && (
                    <div className="flex flex-col items-center gap-2 border-t border-line pt-4 sm:flex-row sm:items-start sm:gap-5">
                      {account.qrSvg ? (
                        // Server-drawn SVG of the code the phone must scan.
                        <div
                          className="shrink-0 rounded-lg border border-line bg-white p-2"
                          dangerouslySetInnerHTML={{
                            __html: account.qrSvg,
                          }}
                        />
                      ) : (
                        <div className="grid size-52 shrink-0 place-items-center rounded-lg border border-dashed border-line text-sm text-ink-soft">
                          Preparing the code…
                        </div>
                      )}
                      <div className="space-y-1 text-sm text-ink-soft">
                        <p className="font-medium text-ink">Scan with the phone</p>
                        <p>WhatsApp → Settings → Linked devices → Link a device, then point it at this code.</p>
                        <p>The code refreshes by itself; keep this page open until the status says Linked.</p>
                      </div>
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
