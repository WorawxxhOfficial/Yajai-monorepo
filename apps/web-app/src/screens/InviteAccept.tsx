/** Opening an invite link after signing in: join the patient's team (FR-SET-1). */
import { useAcceptInvite } from '../api/hooks';
import { usePressKeys } from '../api/pressKey';
import { m } from '../messages';
import { go } from '../router';
import { PageHead, toast } from '../ui/parts';

export function InviteAccept({ token }: { token: string }) {
  const accept = useAcceptInvite();
  const keyFor = usePressKeys();
  const press = () => accept.mutate({ token, key: keyFor(token) }, {
    onSuccess: () => { toast(m.invite.joined); go('/'); },
  });
  return (
    <div className="screen">
      <PageHead title={m.invite.title} />
      <p className="card">{m.invite.body}</p>
      {accept.error && <p className="danger small center" role="alert">{accept.error.message}</p>}
      <button type="button" className="btn primary block" disabled={accept.isPending} onClick={press}>{m.invite.accept}</button>
      <button type="button" className="btn outline block" onClick={() => go('/')}>{m.common.backToOverview}</button>
    </div>
  );
}
