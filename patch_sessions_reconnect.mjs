import fs from 'fs';
let code = fs.readFileSync('src/server/whatsapp/sessions.ts', 'utf8');

code = code.replace(
  'if (needsQr) return update(row.id, { status: \'WAITING\', qr: null, qrAt: null, lastSeenAt: new Date() });',
  `if (needsQr) {
            return update(row.id, { status: 'WAITING', qr: null, qrAt: null, lastSeenAt: new Date() });
          }
          
          // If the socket disconnected but we DON'T need a new QR code (e.g. network drop, timeout, 515 restart),
          // we should NOT mark it OFFLINE if we can avoid it, but keeping it simple: the tick() loop restarts 
          // anything that is LINKED but has no active socket.
          if (code === 515 || code === 428 || code === 408) {
            // Transient error, don't change DB status to offline so it can auto-reconnect
            log.info('whatsapp_transient_close', { id: row.id, code });
            return Promise.resolve();
          }`
);

fs.writeFileSync('src/server/whatsapp/sessions.ts', code);
