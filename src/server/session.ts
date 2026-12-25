import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import type { Role } from '@/lib/permissions';
import { randomToken, sha256 } from './crypto';
import { db } from './db';
import { env } from './env';

const HOUR = 3_600_000;
/** Signed out after a week without use, and after 30 days in any case. */
const IDLE_LIMIT = 7 * 24 * HOUR;
const TOTAL_LIMIT = 30 * 24 * HOUR;

const inProduction = () => env().NODE_ENV === 'production';
/** Plain http:// (an IP address, no TLS) cannot carry Secure or __Host- cookies. */
const plainHttp = () => env().ALLOW_PLAIN_HTTP === 'true';
/** The __Host- prefix makes browsers refuse the cookie unless it is Secure and tied to this host. */
const cookieName = () => (inProduction() && !plainHttp() ? '__Host-sinzo' : 'sinzo');

function cookieOptions() {
  // A cookie is only sent inside another site's frame when it is SameSite=None.
  const embedded = Boolean(env().EMBED_ORIGINS);
  return {
    httpOnly: true,
    path: '/',
    // Browsers drop SameSite=None cookies that are not Secure.
    secure: (inProduction() && !plainHttp()) || embedded,
    sameSite: embedded ? 'none' : 'lax',
    ...(embedded ? { partitioned: true } : {}),
  } as const;
}

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  mustChangePassword: boolean;
  sessionId: string;
};

export async function startSession(userId: string): Promise<void> {
  const token = randomToken();
  const userAgent = (await headers()).get('user-agent')?.slice(0, 200) ?? null;
  await db.session.create({
    data: { id: sha256(token), userId, userAgent, expiresAt: new Date(Date.now() + IDLE_LIMIT) },
  });
  (await cookies()).set(cookieName(), token, { ...cookieOptions(), maxAge: TOTAL_LIMIT / 1000 });
}

/** The signed-in person, or null. Looked up once per request. */
export const getUser = cache(async (): Promise<CurrentUser | null> => {
  const token = (await cookies()).get(cookieName())?.value;
  if (!token) return null;
  const session = await db.session.findUnique({ where: { id: sha256(token) }, include: { user: true } });
  if (!session || !session.user.isActive) return null;

  const now = Date.now();
  const lastPossible = session.createdAt.getTime() + TOTAL_LIMIT;
  if (session.expiresAt.getTime() <= now || lastPossible <= now) return null;

  if (now - session.lastSeenAt.getTime() > HOUR) {
    await db.session.updateMany({
      where: { id: session.id },
      data: { lastSeenAt: new Date(now), expiresAt: new Date(Math.min(now + IDLE_LIMIT, lastPossible)) },
    });
  }

  const { id, name, email, role, mustChangePassword } = session.user;
  return { id, name, email, role, mustChangePassword, sessionId: session.id };
});

export async function endSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(cookieName())?.value;
  if (token) await db.session.deleteMany({ where: { id: sha256(token) } });
  store.set(cookieName(), '', { ...cookieOptions(), maxAge: 0 });
}

/** The visitor's address as reported by the reverse proxy. */
export async function clientIp(): Promise<string> {
  const forwarded = (await headers()).get('x-forwarded-for');
  return forwarded?.split(',').at(-1)?.trim() || 'unknown';
}

/** The signed-in devices of one person, newest activity first. */
export async function listMySessions(userId: string) {
  const rows = await db.session.findMany({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: 'desc' },
    take: 10,
    select: { createdAt: true, lastSeenAt: true, userAgent: true },
  });
  return rows;
}
