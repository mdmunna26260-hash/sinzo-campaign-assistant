import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import '@fontsource-variable/anek-bangla';
import '@fontsource/charm/latin-400.css';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Sinzo Campaigns', template: '%s | Sinzo Campaigns' },
  description: 'Prepare, organize and track WhatsApp campaigns for Sinzo.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#faf9f7', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The security policy needs a fresh nonce, so no page is built ahead of time.
  await connection();
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
