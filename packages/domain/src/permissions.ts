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
