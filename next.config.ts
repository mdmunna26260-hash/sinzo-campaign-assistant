import type { NextConfig } from 'next';

/**
 * Hosts other than the app's own that may submit forms to it. Leave empty in
 * production: behind the bundled Caddy proxy the origin check passes as is.
 * Page security headers are set in src/proxy.ts.
 */
const extraOrigins = (process.env.EXTRA_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

/**
 * In development the app is viewed through a preview origin (an iframe on
 * another host), so Next must be told that host may open dev resources such
 * as hot reload. Without it the page loads but scripts from the dev server
 * are refused. Production does not serve dev resources.
 */
const devOrigins = (process.env.EMBED_ORIGINS ?? '')
  .split(',')
  .map((origin) => {
    const value = origin.trim();
    if (!value) return '';
    try {
      return new URL(value).host;
    } catch {
      return value;
    }
  })
  .filter(Boolean);

const config: NextConfig = {
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  poweredByHeader: false,
  reactStrictMode: true,
  allowedDevOrigins: devOrigins,
  serverExternalPackages: ['read-excel-file', 'write-excel-file', 'pg', 'bullmq', 'ioredis'],
  experimental: {
    serverActions: {
      // Uploads are capped at 5 MB in src/server/files/parse-table.ts. The extra
      // room covers multipart overhead so that limit is the one people see.
      bodySizeLimit: '6mb',
      allowedOrigins: extraOrigins,
    },
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default config;
