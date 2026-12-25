'use server';

import type { ActionResult } from '@/lib/action-result';
import { changePassword, endOtherSessions } from '@/server/auth';
import { text } from '@/server/form';
import { perform } from '@/server/guard';

export async function changeMyPassword(data: FormData): Promise<ActionResult> {
  return perform('app.use', async (user) => {
    await changePassword(user, text(data, 'current'), text(data, 'next'));
    return { message: 'Password changed' };
  });
}

export async function signOutOthers(): Promise<ActionResult> {
  return perform('app.use', async (user) => {
    const ended = await endOtherSessions({ ...user, sessionId: user.sessionId! });
    return { message: ended ? `${ended} other ${ended === 1 ? 'device' : 'devices'} signed out` : 'No other devices were signed in' };
  });
}
