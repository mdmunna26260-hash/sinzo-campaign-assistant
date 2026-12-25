import { db } from '@/server/db';
import { log } from '@/server/log';

export const dynamic = 'force-dynamic';

/** For Docker and uptime checks. Says only whether the app can reach its database. */
export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return new Response('ok', { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    log.error('health_check_failed', error);
    return new Response('database unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
