import { execFileSync } from 'node:child_process';

/** Brings the test database up to date. Refuses to touch anything else. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/sinzo_test';
  const name = new URL(url).pathname.slice(1);
  if (!name.includes('test')) {
    throw new Error(`The tests erase their database. "${name}" does not have "test" in its name, so nothing was run.`);
  }
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}
