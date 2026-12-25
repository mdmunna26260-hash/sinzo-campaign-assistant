import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { SYSTEM } from '../src/server/actor';
import { createUser, resetPassword } from '../src/server/auth';
import { db } from '../src/server/db';
import { UserError } from '../src/server/errors';
import { addStarters } from '../src/server/templates';

/**
 * Creates an admin, or gives an existing person a new password and admin
 * rights. Use it for the first account and when nobody can sign in any more.
 */
async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' } } });
  if (!values.email) throw new UserError('Usage: create-admin --email you@example.com --name "Your name"');

  const email = values.email.trim().toLowerCase();
  const existing = await db.user.findUnique({ where: { email } });
  let password: string;
  if (existing) {
    password = await resetPassword(SYSTEM, existing.id);
    await db.user.update({ where: { id: existing.id }, data: { role: 'ADMIN', isActive: true } });
    // Wrong guesses may have locked the account.
    await db.loginAttempt.deleteMany();
  } else {
    password = (await createUser(SYSTEM, { email, name: values.name ?? 'Admin', role: 'ADMIN' })).password;
  }
  await addStarters(db);

  console.log(`\n${existing ? 'New password for' : 'Admin created:'} ${email}\nTemporary password: ${password}\n\nSign in with it. The app then asks you to choose your own.\n`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof UserError ? error.message : error instanceof Error ? `${error.name}: ${error.message.split('\n').at(-1)}` : 'Failed');
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
