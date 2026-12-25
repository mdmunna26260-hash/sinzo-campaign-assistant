import type { User } from '@/generated/prisma/client';
import type { Role } from '@/lib/permissions';
import { clean } from '@/lib/text';
import type { Actor } from './actor';
import { audit } from './audit';
import { hashPassword, keyedHash, randomToken, verifyPassword } from './crypto';
import { db, type Tx } from './db';
import { UserError } from './errors';

// ------------------------------------------------------------- sign in ---

const WINDOW_MINUTES = 15;
/** Wrong passwords allowed within the window. The per-email limit stops guessing from many places. */
const LIMITS = { sameEmailAndPlace: 5, sameEmail: 25, samePlace: 25 };

const tidyEmail = (email: string) => email.trim().toLowerCase().slice(0, 200);

/** Compared against when the email is unknown, so both cases take equally long. */
let decoy: Promise<string> | undefined;

export async function checkSignIn(email: string, password: string, ip: string): Promise<User> {
  const address = tidyEmail(email);
  if (!address || !password) throw new UserError('Enter your email and password.');
  const emailHash = keyedHash(address, 'login-email');
  const ipHash = keyedHash(ip, 'login-ip');
  const since = { gte: new Date(Date.now() - WINDOW_MINUTES * 60_000) };
  const [both, byEmail, byPlace] = await Promise.all([
    db.loginAttempt.count({ where: { emailHash, ipHash, at: since } }),
    db.loginAttempt.count({ where: { emailHash, at: since } }),
    db.loginAttempt.count({ where: { ipHash, at: since } }),
  ]);
  if (both >= LIMITS.sameEmailAndPlace || byEmail >= LIMITS.sameEmail || byPlace >= LIMITS.samePlace) {
    throw new UserError(`Too many wrong passwords. Wait ${WINDOW_MINUTES} minutes and try again.`);
  }

  const user = await db.user.findUnique({ where: { email: address } });
  decoy ??= hashPassword(randomToken());
  const matches = await verifyPassword(password.slice(0, 200), user?.passwordHash ?? (await decoy));
  if (!user || !user.isActive || !matches) {
    await db.loginAttempt.create({ data: { emailHash, ipHash } });
    throw new UserError('Wrong email or password.');
  }
  await db.$transaction(async (tx) => {
    await tx.loginAttempt.deleteMany({ where: { emailHash, ipHash } });
    await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await audit(tx, user, { action: 'auth.sign_in', entityType: 'user', entityId: user.id, summary: 'Signed in' });
  });
  return user;
}

// ----------------------------------------------------------- passwords ---

export const MIN_PASSWORD = 12;

export function checkNewPassword(password: string, person: { email: string; name: string }): void {
  const fail = (message: string): never => {
    throw new UserError(message, { password: message });
  };
  if (password.length < MIN_PASSWORD) fail(`Use at least ${MIN_PASSWORD} characters.`);
  if (password.length > 200) fail('Use fewer than 200 characters.');
  if (new Set(password).size < 5) fail('This is too easy to guess. Use a longer mix of words.');
  const lower = password.toLowerCase();
  const obvious = [person.email.split('@')[0]!, ...person.name.split(/\s+/), 'sinzo', 'password', '123456', 'qwerty'].filter((word) => word.length > 3);
  const rest = obvious.reduce((text, word) => text.replaceAll(word.toLowerCase(), ''), lower);
  if (rest.length < 6) fail('This is too easy to guess. Use a longer mix of words.');
}

async function savePassword(actor: Actor & { sessionId?: string }, user: User, next: string): Promise<void> {
  checkNewPassword(next, user);
  if (await verifyPassword(next, user.passwordHash)) throw new UserError('Pick a password you have not used here.', { password: 'Same as the old one' });
  const passwordHash = await hashPassword(next);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false } });
    // Whoever knew the old password is signed out everywhere else.
    await tx.session.deleteMany({ where: { userId: user.id, NOT: { id: actor.sessionId ?? '' } } });
    await audit(tx, actor, { action: 'auth.password', entityType: 'user', entityId: user.id, summary: 'Changed their password' });
  });
}

export async function changePassword(actor: Actor & { sessionId?: string }, current: string, next: string): Promise<void> {
  const user = await db.user.findUniqueOrThrow({ where: { id: actor.id! } });
  if (!(await verifyPassword(current, user.passwordHash))) {
    throw new UserError('Your current password is not right.', { current: 'Not right' });
  }
  await savePassword(actor, user, next);
}

/** For the first sign-in and after a reset. They typed the temporary password a moment ago. */
export async function replaceTemporaryPassword(actor: Actor & { sessionId?: string }, next: string): Promise<void> {
  const user = await db.user.findUniqueOrThrow({ where: { id: actor.id! } });
  if (!user.mustChangePassword) throw new UserError('Your password is already set. Change it on your account page.');
  await savePassword(actor, user, next);
}

/** Signs this person out on every other phone and computer. */
export async function endOtherSessions(actor: Actor & { sessionId: string }): Promise<number> {
  return db.$transaction(async (tx) => {
    const { count } = await tx.session.deleteMany({ where: { userId: actor.id!, NOT: { id: actor.sessionId } } });
    if (count > 0) await audit(tx, actor, { action: 'auth.sign_out_others', entityType: 'user', entityId: actor.id!, summary: 'Signed out their other devices' });
    return count;
  });
}

// --------------------------------------------------------------- people ---

/** Easy to read out and type: no 0/O or 1/l. */
function temporaryPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const chars = [...randomToken().replace(/[^A-Za-z0-9]/g, '')].map((char) => letters[char.charCodeAt(0) % letters.length]);
  return [0, 4, 8, 12].map((start) => chars.slice(start, start + 4).join('')).join('-');
}

/** Everyone who can be put in charge of a campaign. */
export const listActiveUsers = () => db.user.findMany({ where: { isActive: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, role: true } });

export type UserInput = { name: string; email: string; role: Role };

function readUser(input: UserInput) {
  const name = clean(input.name)?.slice(0, 80);
  const email = tidyEmail(input.email);
  const fields: Record<string, string> = {};
  if (!name) fields.name = 'Enter a name';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = 'Enter an email address';
  const first = Object.values(fields)[0];
  if (first) throw new UserError(`${first}.`, fields);
  return { name: name!, email, role: input.role };
}

async function rejectTakenEmail(email: string, exceptId?: string) {
  const other = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (other && other.id !== exceptId) throw new UserError('Someone already signs in with this email.', { email: 'Already in use' });
}

/** Returns the temporary password. It is shown once and not stored. */
export async function createUser(actor: Actor, input: UserInput): Promise<{ id: string; password: string }> {
  const data = readUser(input);
  await rejectTakenEmail(data.email);
  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  return db.$transaction(async (tx) => {
    const user = await tx.user.create({ data: { ...data, passwordHash, mustChangePassword: true } });
    await audit(tx, actor, { action: 'user.create', entityType: 'user', entityId: user.id, summary: `Added ${user.name} as ${user.role.toLowerCase()}` });
    return { id: user.id, password };
  });
}

/** Without an active admin nobody could manage the app any more. */
async function requireAnotherAdmin(tx: Tx, userId: string) {
  // Everyone who changes admins waits here, so two people cannot remove each other.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(7002)`;
  const others = await tx.user.count({ where: { role: 'ADMIN', isActive: true, NOT: { id: userId } } });
  if (others === 0) throw new UserError('This is the only admin. Make someone else an admin first.');
}

export async function updateUser(actor: Actor, id: string, input: UserInput & { isActive: boolean }): Promise<void> {
  const data = readUser(input);
  await rejectTakenEmail(data.email, id);
  if (id === actor.id && !input.isActive) throw new UserError('You cannot turn off your own account.');
  await db.$transaction(async (tx) => {
    const before = await tx.user.findUnique({ where: { id } });
    if (!before) throw new UserError('This person no longer exists.');
    if (before.role === 'ADMIN' && before.isActive && (data.role !== 'ADMIN' || !input.isActive)) await requireAnotherAdmin(tx, id);
    await tx.user.update({ where: { id }, data: { ...data, isActive: input.isActive } });
    if (!input.isActive) await tx.session.deleteMany({ where: { userId: id } });
    const changes = [
      before.role !== data.role && `role to ${data.role.toLowerCase()}`,
      before.isActive !== input.isActive && (input.isActive ? 'turned on' : 'turned off'),
      before.email !== data.email && 'email',
      before.name !== data.name && 'name',
    ].filter(Boolean);
    if (changes.length) await audit(tx, actor, { action: 'user.update', entityType: 'user', entityId: id, summary: `Changed ${data.name}: ${changes.join(', ')}` });
  });
}

export async function resetPassword(actor: Actor, id: string): Promise<string> {
  if (id === actor.id) throw new UserError('Change your own password on your account page.');
  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  await db.$transaction(async (tx) => {
    const user = await tx.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true } });
    await tx.session.deleteMany({ where: { userId: id } });
    await audit(tx, actor, { action: 'user.reset_password', entityType: 'user', entityId: id, summary: `Reset the password of ${user.name}` });
  });
  return password;
}
