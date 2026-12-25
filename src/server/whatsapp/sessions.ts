import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { DisconnectReason, makeWASocket, useMultiFileAuthState as loadAuthState } from '@whiskeysockets/baileys';
import { db } from '@/server/db';
import { env } from '@/server/env';
import { log } from '@/server/log';

/** Where each account's keys live. Only the worker ever touches this folder. */
export const authRoot = () => path.resolve(env().WHATSAPP_DATA_DIR ?? './data/whatsapp');

/** WhatsApp closes the socket when nobody scanned the code it was showing. */
const QR_EXPIRED = 408;
/** How many fresh codes are offered before the person has to press Reconnect. */
const QR_RESTARTS = 12;

/** What WhatsApp says about a message after it was accepted. */
export type AckState = 'DELIVERED' | 'READ' | 'FAILED';

/** Baileys reports a number; 0 is an error, 3 delivered, 4 and 5 read. */
const ACKS: Record<number, AckState> = { 0: 'FAILED', 3: 'DELIVERED', 4: 'READ', 5: 'READ' };

export type Outgoing = { jid: string; text: string; imageUrl: string | null };

type Events = {
  onQr: (qr: string) => Promise<void>;
  onOpen: (phone: string, jid: string) => Promise<void>;
  /** needsQr means WhatsApp forgot the device, so a fresh scan is required. */
  onClose: (code: number | null, needsQr: boolean) => Promise<void>;
  onAlive: () => void;
  /** WhatsApp's report about a message that was handed to it earlier. */
  onAck: (externalId: string, state: AckState) => Promise<void>;
};
export type StartSocket = (
  dir: string,
  events: Events,
) => Promise<{ end: () => void | Promise<void>; send: (message: Outgoing) => Promise<string> }>;

/** One socket per account, speaking WhatsApp's own Web protocol. */
const baileysStart: StartSocket = async (dir, events) => {
  await mkdir(dir, { recursive: true });
  const { state, saveCreds } = await loadAuthState(dir);
  const sock = makeWASocket({ auth: state });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('messages.update', (updates) => {
    for (const item of updates) {
      const id = item.key?.id;
      const status = item.update?.status;
      const state_ = typeof status === 'number' ? ACKS[status] : undefined;
      if (id && state_) void events.onAck(id, state_);
    }
  });
  sock.ev.on('connection.update', (update) => {
    events.onAlive();
    if (update.qr) void events.onQr(update.qr);
    if (update.connection === 'open') {
      const jid = sock.user?.id ?? '';
      void events.onOpen(jid.split('@')[0]?.split(':')[0] ?? '', jid);
    }
    if (update.connection === 'close') {
      const error = update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined;
      const code = error?.output?.statusCode ?? null;
      void events.onClose(code, code === DisconnectReason.loggedOut);
    }
  });
  const closable = sock as unknown as {
    end?: (reason?: Error) => void;
    sendMessage?: (jid: string, content: unknown) => Promise<{ key?: { id?: string } } | undefined>;
  };
  return {
    end: () => {
      try {
        closable.end?.();
      } catch {
        // Already gone.
      }
    },
    // Throws when the socket is gone; the caller turns that into a failed task.
    send: async ({ jid, text, imageUrl }) => {
      const content = imageUrl ? { image: { url: imageUrl }, caption: text } : { text };
      const sent = await closable.sendMessage?.(jid, content);
      return sent?.key?.id ?? '';
    },
  };
};

/** One connected account: its socket, its key folder, and whether it is open. */
type Live = { end: () => void | Promise<void>; send: (message: Outgoing) => Promise<string>; dir: string; open: boolean };

/**
 * Keeps one socket alive per linked account: starts sockets for rows the UI
 * created, stores the QR code for the browser to draw, marks accounts linked
 * or offline, and closes sockets whose row was removed. The socket factory is
 * injectable so the tests never touch the network.
 */
export function createSessionManager(
  start: StartSocket = baileysStart,
  options: { root?: string; intervalMs?: number; onAck?: (externalId: string, state: AckState) => Promise<void> } = {},
) {
  const dirFor = (authDir: string) => path.join(options.root ?? authRoot(), authDir);
  const live = new Map<string, Live>();
  const beats = new Map<string, number>();
  /** Expired codes replaced so far, per account. Cleared once a scan works. */
  const restarts = new Map<string, number>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  // A row can disappear while its socket is open (the account was removed).
  const update = async (id: string, data: Record<string, unknown>) => {
    try {
      await db.whatsAppAccount.update({ where: { id }, data });
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2025') throw error;
    }
  };

  const open = async (row: { id: string; authDir: string; phone: string | null }) => {
    const dir = dirFor(row.authDir);
    let stopping = false;
    try {
      const handle = await start(dir, {
        onQr: (qr) => update(row.id, { qr, qrAt: new Date() }),
        onOpen: (phone, jid) => {
          log.info('whatsapp_linked', { id: row.id, phone });
          restarts.delete(row.id);
          const handle = live.get(row.id);
          if (handle) handle.open = true;
          return update(row.id, { status: 'LINKED', phone, jid, qr: null, lastSeenAt: new Date() });
        },
        onAck: (externalId, state) => options.onAck?.(externalId, state) ?? Promise.resolve(),
        onClose: (code, needsQr) => {
          const handle = live.get(row.id);
          if (handle) handle.open = false;
          live.delete(row.id);
          if (stopped || stopping) return Promise.resolve();
          if (needsQr) return update(row.id, { status: 'WAITING', qr: null, qrAt: null, lastSeenAt: new Date() });
          // WhatsApp gives up on a code nobody scanned. Show a new one instead of
          // making the person press Reconnect, but stop after a while so a page
          // left open overnight does not register forever.
          if (code === QR_EXPIRED && row.phone === null) {
            const tries = (restarts.get(row.id) ?? 0) + 1;
            restarts.set(row.id, tries);
            if (tries <= QR_RESTARTS) {
              log.info('whatsapp_qr_restart', { id: row.id, tries });
              return update(row.id, { status: 'WAITING', qr: null, qrAt: null, lastSeenAt: new Date() });
            }
          }
          log.info('whatsapp_closed', { id: row.id, code });
          return update(row.id, { status: 'OFFLINE', lastSeenAt: new Date() });
        },
        onAlive: () => {
          const now = Date.now();
          if (now - (beats.get(row.id) ?? 0) < 60_000) return;
          beats.set(row.id, now);
          void update(row.id, { lastSeenAt: new Date() });
        },
      });
      const wrapped: Live = {
        dir,
        open: false,
        send: handle.send,
        end: async () => {
          stopping = true;
          await handle.end();
        },
      };
      if (stopped) {
        await wrapped.end();
        return;
      }
      live.set(row.id, wrapped);
    } catch (error) {
      log.error('whatsapp_start_failed', error, { id: row.id });
      await update(row.id, { status: 'OFFLINE' });
    }
  };

  const tick = async () => {
    if (stopped) return;
    try {
      const rows = await db.whatsAppAccount.findMany({
        where: { status: { in: ['WAITING', 'LINKED'] } },
        select: { id: true, authDir: true, status: true, qrAt: true, phone: true },
      });
      const ids = new Set(rows.map((row) => row.id));
      for (const [id, handle] of [...live]) {
        if (ids.has(id)) continue;
        live.delete(id);
        beats.delete(id);
        restarts.delete(id);
        await handle.end();
        await rm(handle.dir, { recursive: true, force: true }).catch(() => undefined);
      }
      for (const row of rows) {
        const handle = live.get(row.id);
        // WhatsApp expires a QR code in about a while. Replace a stale one so
        // the page never shows a code the phone will refuse.
        const staleQr = row.status === 'WAITING' && row.qrAt !== null && Date.now() - row.qrAt.getTime() > 90_000;
        if (handle && staleQr) {
          await handle.end();
          live.delete(row.id);
          await open(row);
          continue;
        }
        if (!handle) await open(row);
      }
    } catch (error) {
      log.error('whatsapp_poll_failed', error);
    }
  };

  return {
    start(intervalMs = options.intervalMs ?? 4000) {
      timer = setInterval(() => void tick(), intervalMs);
      void tick();
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      await Promise.allSettled([...live.values()].map((handle) => Promise.resolve(handle.end())));
      live.clear();
      beats.clear();
      restarts.clear();
    },
    tick,
    /**
     * Hands one message to an account. Null means "not connected right now":
     * the caller keeps the message for a later tick instead of failing it.
     */
    async send(accountId: string, message: Outgoing): Promise<string | null> {
      const handle = live.get(accountId);
      if (!handle || !handle.open) return null;
      return handle.send(message);
    },
    liveCount: () => live.size,
  };
}
