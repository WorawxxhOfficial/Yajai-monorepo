/** Append-only audit log (BRD 8). Callers must never put health notes in `details`. */
import type { Db } from '../client';
import { auditLog } from '../schema';

export interface AuditEntry {
  actorType: 'user' | 'line' | 'system' | 'device' | 'operator';
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  at: Date;
}

export async function appendAudit(db: Db, e: AuditEntry): Promise<void> {
  await db.insert(auditLog).values({ ...e, details: e.details ?? {} });
}
