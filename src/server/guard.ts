import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { z } from 'zod';
import type { ActionResult } from '@/lib/action-result';
import { can, type Permission } from '@/lib/permissions';
import { UserError } from './errors';
import { log } from './log';
import { getUser, type CurrentUser } from './session';

/** Use at the top of every page. */
export async function requireUser(permission: Permission = 'app.use'): Promise<CurrentUser> {
  const user = await getUser();
  if (!user) redirect('/login');
  if (user.mustChangePassword) redirect('/new-password');
  if (!can(user.role, permission)) redirect('/no-access');
  return user;
}

type Outcome<T> = Omit<Extract<ActionResult<T>, { ok: true }>, 'ok'> | void;

/**
 * Wraps every server action: checks who is asking, turns expected problems into
 * messages for the form, and logs the rest without customer data.
 */
export async function perform<T = undefined>(
  permission: Permission,
  work: (user: CurrentUser) => Promise<Outcome<T>>,
): Promise<ActionResult<T>> {
  try {
    const user = await getUser();
    if (!user) return { ok: false, message: 'You were signed out. Open the app again and sign in.' };
    if (user.mustChangePassword) return { ok: false, message: 'Choose a new password first.' };
    if (!can(user.role, permission)) return { ok: false, message: 'Your role does not allow this. Ask an admin.' };
    const outcome = (await work(user)) ?? {};
    revalidatePath('/', 'layout');
    return { ok: true, ...outcome };
  } catch (error) {
    unstable_rethrow(error);
    return toFailure(error);
  }
}

export function toFailure(error: unknown): { ok: false; message: string; fields?: Record<string, string> } {
  if (error instanceof UserError) return { ok: false, message: error.message, fields: error.fields };
  if (error instanceof z.ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of error.issues) fields[issue.path.join('.')] ??= issue.message;
    return { ok: false, message: Object.values(fields)[0] ?? 'Check what you entered.', fields };
  }
  log.error('action_failed', error);
  return { ok: false, message: 'Something went wrong and nothing was saved. Try again.' };
}
