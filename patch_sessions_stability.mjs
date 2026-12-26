import fs from 'fs';
let code = fs.readFileSync('src/server/whatsapp/sessions.ts', 'utf8');

const stableConfig = `  const sock = makeWASocket({ 
    auth: state,
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    generateHighQualityLinkPreview: true,
    browser: ['Sinzo Campaign Assistant', 'Chrome', '20.0.04'],
    syncFullHistory: false
  });`;

code = code.replace(
  'const sock = makeWASocket({ auth: state });',
  stableConfig
);

// We need to implement proper reconnect logic for specific DisconnectReasons
// 428 is Connection Closed, 515 is restart required
code = code.replace(
  'void events.onClose(code, code === DisconnectReason.loggedOut);',
  `
      const shouldReconnect = code !== DisconnectReason.loggedOut && code !== QR_EXPIRED;
      if (shouldReconnect) {
        log.info('whatsapp_reconnecting', { code, msg: 'Attempting to reconnect' });
        // Instead of completely closing it down and making the user re-scan, we just let the 
        // tick() function restart the socket in the next cycle by keeping it 'LINKED'.
        // Only trigger onClose if it's logged out or expired, otherwise we let the manager self-heal
        if (code !== 515 && code !== 428) {
           void events.onClose(code, false); 
        } else {
           // We forcibly kill the current handle so the next tick() revives it using saved auth
           void events.onClose(code, false);
        }
      } else {
        void events.onClose(code, true);
      }`
);

fs.writeFileSync('src/server/whatsapp/sessions.ts', code);
