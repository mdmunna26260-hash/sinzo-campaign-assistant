import type { Prisma } from '@/generated/prisma/client';
import type { Actor } from './actor';
import { db, type Tx } from './db';

export type AuditEntry = {
  /** "area.verb", for example "contacts.import". */
  action: string;
  /** One sentence for people. Phone numbers must be masked: entries outlive contacts. */
  summary: string;
  entityType?: string;
  entityId?: string;
  meta?: Prisma.InputJsonValue;
};

/** Pass the transaction, so a change and its record are saved together or not at all. */
export async function audit(tx: Tx, actor: Actor, entry: AuditEntry): Promise<void> {
  await tx.auditLog.create({ data: { ...entry, userId: actor.id, userLabel: actor.name } });
}

export const AUDIT_PAGE_SIZE = 50;

/** The activity log, newest first. Phone numbers were masked when it was written. */
export async function listAudit(page: number) {
  const [total, rows] = await Promise.all([
    db.auditLog.count(),
    db.auditLog.findMany({ orderBy: [{ at: 'desc' }, { id: 'desc' }], skip: (page - 1) * AUDIT_PAGE_SIZE, take: AUDIT_PAGE_SIZE }),
  ]);
  return { total, rows, pages: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)) };
}
