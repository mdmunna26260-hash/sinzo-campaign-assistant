'use server';

import type { ActionResult } from '@/lib/action-result';
import { checkSignIn, replaceTemporaryPassword } from '@/server/auth';
import { UserError } from '@/server/errors';
import { text } from '@/server/form';
import { toFailure } from '@/server/guard';
import { clientIp, endSession, getUser, startSession } from '@/server/session';

export async function signIn(data: FormData): Promise<ActionResult> {
  try {
    const user = await checkSignIn(text(data, 'email'), text(data, 'password'), await clientIp());
    await startSession(user.id);
    return { ok: true, href: user.mustChangePassword ? '/new-password' : '/' };
  } catch (error) {
    return toFailure(error);
  }
}

export async function choosePassword(data: FormData): Promise<ActionResult> {
  try {
    const user = await getUser();
    if (!user) throw new UserError('You were signed out. Sign in again with the temporary password.');
    await replaceTemporaryPassword(user, text(data, 'password'));
    return { ok: true, href: '/' };
  } catch (error) {
    return toFailure(error);
  }
}

export async function signOut(): Promise<ActionResult> {
  try {
    await endSession();
    return { ok: true, href: '/login' };
  } catch (error) {
    return toFailure(error);
  }
}
