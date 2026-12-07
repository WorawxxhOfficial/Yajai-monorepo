/** Google sign-in (FR-AUTH-2): find, link or create the user for a Google identity. BRD Q33. */
import { findUserByEmail, findUserByGoogleSub, insertGoogleUser, linkGoogleSub, type UserRow } from '../db/repositories/users';
import type { Deps } from '../deps';
import { GoogleLoginError, type GoogleIdentity } from '../oidc/google';

/**
 * Known Google account → that user. A verified email that matches an account with no Google link yet →
 * link it (Google has proved the address). Otherwise a new user without a password.
 */
export function userForGoogle(deps: Pick<Deps, 'database'>, id: GoogleIdentity): Promise<UserRow> {
  return deps.database.db.transaction(async (tx) => {
    const known = await findUserByGoogleSub(tx, id.sub);
    if (known) return known;
    const byEmail = id.email ? await findUserByEmail(tx, id.email) : null;
    if (byEmail) {
      const linked = await linkGoogleSub(tx, byEmail.id, id.sub);
      if (!linked) throw new GoogleLoginError('the email belongs to an account linked to another Google account');
      return linked;
    }
    const made = await insertGoogleUser(tx, { googleSub: id.sub, email: id.email, displayName: id.name });
    if (!made) throw new GoogleLoginError('the account was created by a parallel sign-in; try again');
    return made;
  });
}
