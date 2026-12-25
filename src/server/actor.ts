import type { Role } from '@/lib/permissions';

/** Who is doing something. Background jobs act as SYSTEM. */
export type Actor = { id: string | null; name: string; role: Role };

export const SYSTEM: Actor = { id: null, name: 'Automatic', role: 'ADMIN' };
