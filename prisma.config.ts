import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // Only migration commands need a real URL. `prisma generate` does not
    // connect, so image builds work without one.
    url: process.env.DATABASE_URL ?? 'postgresql://unused:unused@localhost:5432/unused',
  },
});
