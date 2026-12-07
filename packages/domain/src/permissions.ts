import { PERMISSIONS, type Action, type MemberRole } from '@yajai/contract';

/**
 * BRD 9.4: may this role do this action? `isClaimer` matters only for group members confirming
 * a round they claimed (BRD 4.5). The API calls this on every endpoint.
 */
export function can(role: MemberRole, action: Action, ctx: { isClaimer?: boolean } = {}): boolean {
  const grant = PERMISSIONS[action][role];
  if (grant === 'if_claimer') return ctx.isClaimer === true;
  return grant === 'yes';
}

/**
 * A member can hold more than one role: a caregiver who is also the patient ("ฉันกินยาเอง", FR-ONB-1)
 * may take pills and edit the schedule. Allowed when any role allows it.
 */
export const canAny = (roles: readonly MemberRole[], action: Action, ctx: { isClaimer?: boolean } = {}) =>
  roles.some((r) => can(r, action, ctx));
