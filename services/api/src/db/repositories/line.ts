/** LINE links, care groups and link codes (FR-LINE-1…3, FR-LINE-7). */
import { and, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../client';
import { lineGroups, lineLinks, linkCodes } from '../schema';

export type LineLinkRow = typeof lineLinks.$inferSelect;
export type LineGroupRow = typeof lineGroups.$inferSelect;
export type LinkCodeRow = typeof linkCodes.$inferSelect;

export async function insertLinkCode(
  tx: Db, c: { codeHash: string; purpose: 'private' | 'group'; patientId: string | null; userId: string; expiresAt: Date; at: Date },
): Promise<void> {
  await tx.insert(linkCodes).values({ codeHash: c.codeHash, purpose: c.purpose, patientId: c.patientId, userId: c.userId, expiresAt: c.expiresAt, createdAt: c.at });
}

/** An unused, unexpired code with this hash, locked for the caller's transaction. */
export async function lockLiveCode(tx: Db, codeHash: string, now: Date): Promise<LinkCodeRow | null> {
  const [row] = await tx.select().from(linkCodes)
    .where(and(eq(linkCodes.codeHash, codeHash), isNull(linkCodes.usedAt), gt(linkCodes.expiresAt, now)))
    .limit(1).for('update');
  return row ?? null;
}

export async function markCodeUsed(tx: Db, id: string, at: Date): Promise<void> {
  await tx.update(linkCodes).set({ usedAt: at }).where(eq(linkCodes.id, id));
}

/** Link a LINE user to an owner; a LINE user has one link, so an older one is replaced. */
export async function upsertLineLink(tx: Db, l: { ownerType: 'user' | 'patient'; ownerId: string; lineUserId: string; at: Date }): Promise<void> {
  await tx.insert(lineLinks).values({ ownerType: l.ownerType, ownerId: l.ownerId, lineUserId: l.lineUserId, linkedAt: l.at })
    .onConflictDoUpdate({ target: lineLinks.lineUserId, set: { ownerType: l.ownerType, ownerId: l.ownerId, linkedAt: l.at } });
}

export async function findLineLink(db: Db, lineUserId: string): Promise<LineLinkRow | null> {
  const [row] = await db.select().from(lineLinks).where(eq(lineLinks.lineUserId, lineUserId)).limit(1);
  return row ?? null;
}

export async function linksOfOwners(db: Db, ownerType: 'user' | 'patient', ownerIds: readonly string[]): Promise<LineLinkRow[]> {
  if (ownerIds.length === 0) return [];
  return db.select().from(lineLinks).where(and(eq(lineLinks.ownerType, ownerType), inArray(lineLinks.ownerId, [...ownerIds])));
}

export async function deleteLineLink(tx: Db, lineUserId: string): Promise<void> {
  await tx.delete(lineLinks).where(eq(lineLinks.lineUserId, lineUserId));
}

export async function groupOfPatient(db: Db, patientId: string): Promise<LineGroupRow | null> {
  const [row] = await db.select().from(lineGroups).where(eq(lineGroups.patientId, patientId)).limit(1);
  return row ?? null;
}

/** Care groups of several patients in one query. */
export async function groupsOfPatients(db: Db, patientIds: readonly string[]): Promise<Map<string, LineGroupRow>> {
  if (patientIds.length === 0) return new Map();
  const rows = await db.select().from(lineGroups).where(inArray(lineGroups.patientId, [...patientIds]));
  return new Map(rows.map((r) => [r.patientId, r]));
}

export async function findLineGroup(db: Db, lineGroupId: string): Promise<LineGroupRow | null> {
  const [row] = await db.select().from(lineGroups).where(eq(lineGroups.lineGroupId, lineGroupId)).limit(1);
  return row ?? null;
}

/** Make `lineGroupId` the care group of the patient, replacing the patient's earlier group. */
export async function setPatientGroup(tx: Db, g: { patientId: string; lineGroupId: string; name: string | null; at: Date }): Promise<void> {
  await tx.delete(lineGroups).where(eq(lineGroups.patientId, g.patientId));
  await tx.insert(lineGroups).values({ patientId: g.patientId, lineGroupId: g.lineGroupId, name: g.name, linkedAt: g.at });
}

export async function deleteLineGroup(tx: Db, lineGroupId: string): Promise<void> {
  await tx.delete(lineGroups).where(eq(lineGroups.lineGroupId, lineGroupId));
}

/** LINE chats linked to a patient have no foreign key (owner is user or patient), so they are removed by hand. */
export async function deleteLinksOfOwner(tx: Db, ownerType: 'user' | 'patient', ownerId: string): Promise<void> {
  await tx.delete(lineLinks).where(and(eq(lineLinks.ownerType, ownerType), eq(lineLinks.ownerId, ownerId)));
}
