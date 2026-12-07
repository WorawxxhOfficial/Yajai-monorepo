/** Who a message about a patient reaches, and where (BRD 4.3 table "ส่งถึง"). */
import type { RecipientKind } from '@yajai/contract';
import type { Db } from '../db/client';
import { groupOfPatient, linksOfOwners } from '../db/repositories/line';
import { listMembers } from '../db/repositories/members';
import { subscriptionsOfUsers } from '../db/repositories/push';

/** One address: `person` is who it reaches (caps count per person), `recipient` is the address itself. */
export interface Address {
  kind: RecipientKind;
  channel: 'line' | 'push';
  recipient: string;
  person: string;
}

export interface Recipients {
  patient: Address[];
  caregiver: Address[];
  group: Address[];
}

export const lineAddress = (lineUserIdOrGroup: string) => `line:${lineUserIdOrGroup}`;
export const pushAddress = (subscriptionId: string) => `push:${subscriptionId}`;

/** Everyone who can be told about this patient, by recipient kind. */
export async function recipientsOf(db: Db, patientId: string): Promise<Recipients> {
  const members = await listMembers(db, patientId);
  const patientUsers = members.filter((m) => m.role === 'patient' || m.isSelf).map((m) => m.userId);
  const caregiverUsers = members.filter((m) => m.role === 'caregiver').map((m) => m.userId);
  const userIds = [...new Set([...patientUsers, ...caregiverUsers])];
  const [userLinks, patientLinks, subs, group] = await Promise.all([
    linksOfOwners(db, 'user', userIds),
    linksOfOwners(db, 'patient', [patientId]),
    subscriptionsOfUsers(db, userIds),
    groupOfPatient(db, patientId),
  ]);
  const addressesOf = (kind: RecipientKind, users: readonly string[]): Address[] => [
    ...userLinks.filter((l) => users.includes(l.ownerId))
      .map((l) => ({ kind, channel: 'line' as const, recipient: lineAddress(l.lineUserId), person: `user:${l.ownerId}` })),
    ...subs.filter((s) => users.includes(s.userId))
      .map((s) => ({ kind, channel: 'push' as const, recipient: pushAddress(s.id), person: `user:${s.userId}` })),
  ];
  return {
    patient: [
      ...addressesOf('patient', patientUsers),
      ...patientLinks.map((l) => ({ kind: 'patient' as const, channel: 'line' as const, recipient: lineAddress(l.lineUserId), person: `patient:${patientId}` })),
    ],
    caregiver: addressesOf('caregiver', caregiverUsers),
    group: group ? [{ kind: 'group', channel: 'line', recipient: lineAddress(group.lineGroupId), person: `group:${group.lineGroupId}` }] : [],
  };
}
