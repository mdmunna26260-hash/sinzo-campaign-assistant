import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@/generated/prisma/client';

function createClient() {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 10 }),
    // The default format prints query values, which here are customer details.
    errorFormat: 'minimal',
    transactionOptions: { maxWait: 10_000, timeout: 20_000 },
  });
}

const store = globalThis as typeof globalThis & { sinzoDb?: PrismaClient };

/**
 * Created on first use, so scripts can load .env before it reads DATABASE_URL.
 * Kept across hot reloads in development.
 */
export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_, property) {
    const client = (store.sinzoDb ??= createClient());
    const value: unknown = Reflect.get(client, property, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

export type Tx = Prisma.TransactionClient;

/** Big imports and send lists write thousands of rows in one go. */
export const LONG_TRANSACTION = { timeout: 120_000 } as const;

export function chunk<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}
