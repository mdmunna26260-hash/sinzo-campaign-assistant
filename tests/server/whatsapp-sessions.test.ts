import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { db } from '@/server/db';
import { createSessionManager, type StartSocket } from '@/server/whatsapp/sessions';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'wa-sessions-'));
});

afterEach(async () => {
  await db.whatsAppAccount.deleteMany();
  await rm(root, { recursive: true, force: true });
});

/** A socket that never touches the network: the test drives its events by hand. */
function fakeStart() {
  const started: { dir: string; events: Parameters<StartSocket>[1]; end: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn> }[] = [];
  const start: StartSocket = async (dir, events) => {
    const end = vi.fn();
    const send = vi.fn(async () => 'SENT-ID');
    started.push({ dir, events, end, send });
    return { end, send };
  };
  return { start, started };
}

type RowData = {
  label?: string;
  authDir?: string;
  status?: 'WAITING' | 'LINKED' | 'OFFLINE';
  qr?: string | null;
  qrAt?: Date | null;
  phone?: string | null;
};

const makeRow = (data: RowData = {}) =>
  db.whatsAppAccount.create({ data: { label: 'Main shop', authDir: `acct_${randomUUID()}`, ...data } });

describe('the session manager', () => {
  test('a waiting account gets a socket, and the QR code lands on its row', async () => {
    const row = await makeRow();
    const { start, started } = fakeStart();
    const manager = createSessionManager(start, { root });

    await manager.tick();
    expect(started).toHaveLength(1);
    expect(started[0]!.dir).toBe(path.join(root, row.authDir));

    await started[0]!.events.onQr('qr-value');
    const after = await db.whatsAppAccount.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.qr).toBe('qr-value');
    expect(after.qrAt).not.toBeNull();
  });

  test('a scan flips the row to Linked with the phone number', async () => {
    const row = await makeRow();
    const { start, started } = fakeStart();
    const manager = createSessionManager(start, { root });
    await manager.tick();

    await started[0]!.events.onOpen('8801712345678', '8801712345678:2@s.whatsapp.net');
    const after = await db.whatsAppAccount.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe('LINKED');
    expect(after.phone).toBe('8801712345678');
    expect(after.jid).toBe('8801712345678:2@s.whatsapp.net');
    expect(after.qr).toBeNull();
  });

  test('when WhatsApp forgets the device, the row asks for a fresh scan', async () => {
    const row = await makeRow({ status: 'LINKED', phone: '8801712345678', qr: null });
    const { start, started } = fakeStart();
    const manager = createSessionManager(start, { root });
    await manager.tick();

    await started[0]!.events.onClose(null, true);
    const after = await db.whatsAppAccount.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe('WAITING');
    expect(after.qr).toBeNull();
    expect(after.qrAt).toBeNull();
  });

  test('a dropped connection goes offline', async () => {
    const row = await makeRow({ status: 'LINKED', phone: '8801712345678' });
    const { start, started } = fakeStart();
    const manager = createSessionManager(start, { root });
    await manager.tick();

    await started[0]!.events.onClose(401, false);
    const after = await db.whatsAppAccount.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe('OFFLINE');
  });

  test('an offline row is left alone until the UI asks again', async () => {
    await makeRow({ status: 'OFFLINE' });
    const { start, started } = fakeStart();
    const manager = createSessionManager(start, { root });
    await manager.tick();
    expect(started).toHaveLength(0);
  });

  test('a removed row closes its socket, deletes its keys, and later close events do not crash', async () => {
    const row = await makeRow();
    const { start, started } = fakeStart();
    const manager = createSessionManager(start, { root });
    await manager.tick();
    const dir = started[0]!.dir;
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'creds.json'), '{}');

    await db.whatsAppAccount.delete({ where: { id: row.id } });
    await manager.tick();
    expect(started[0]!.end).toHaveBeenCalled();
    expect(existsSync(dir)).toBe(false);

    // The socket's own close event arrives after the row is gone.
    await expect(started[0]!.events.onClose(401, false)).resolves.toBeUndefined();
  });

  test('a waiting QR older than 90 seconds is replaced with a fresh socket', async () => {
    await makeRow({ status: 'WAITING', qr: 'stale', qrAt: new Date(Date.now() - 120_000) });
    const { start, started } = fakeStart();
    const manager = createSessionManager(start, { root });

    await manager.tick();
    expect(started).toHaveLength(1);
    await manager.tick();
    expect(started).toHaveLength(2);
    expect(started[0]!.end).toHaveBeenCalled();
  });

  test('a code nobody scanned is replaced instead of marking the account offline', async () => {
    const row = await makeRow();
    const { start, started } = fakeStart();
    const manager = createSessionManager(start, { root });

    await manager.tick();
    await started[0]!.events.onClose(408, false);

    const after = await db.whatsAppAccount.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe('WAITING');
    expect(after.qr).toBeNull();

    // The next tick offers a fresh code without anyone pressing Reconnect.
    await manager.tick();
    expect(started).toHaveLength(2);
  });

  test('an account that was linked before goes offline when the phone drops it', async () => {
    const row = await makeRow({ status: 'LINKED', phone: '8801712345678' });
    const { start, started } = fakeStart();
    const manager = createSessionManager(start, { root });

    await manager.tick();
    await started[0]!.events.onClose(408, false);

    const after = await db.whatsAppAccount.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe('OFFLINE');
  });

  test('it stops offering new codes after many expired ones', async () => {
    const row = await makeRow();
    const { start, started } = fakeStart();
    const manager = createSessionManager(start, { root });

    await manager.tick();
    for (let i = 0; i < 12; i += 1) {
      await started[i]!.events.onClose(408, false);
      await manager.tick();
    }
    await started[12]!.events.onClose(408, false);

    const after = await db.whatsAppAccount.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe('OFFLINE');
  });

  test('an account whose socket cannot start is marked offline', async () => {
    const row = await makeRow();
    const start: StartSocket = async () => {
      throw new Error('boom');
    };
    const manager = createSessionManager(start, { root });
    await manager.tick();
    const after = await db.whatsAppAccount.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe('OFFLINE');
  });
});
