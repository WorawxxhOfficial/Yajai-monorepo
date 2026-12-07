/** Team members with roles, invite links and removal (FR-SET-1). */
import { useState } from 'react';
import type { AppRole, Member, Patient } from '@yajai/contract';
import { can, dateKey, fmtTime, weekday } from '@yajai/domain';
import { useCreateInvite, useMemberResetLink, useMembers, useRemoveMember } from '../api/hooks';
import type { InviteLink } from '../api/client';
import { usePressKeys } from '../api/pressKey';
import { m } from '../messages';
import { Avatar, LoadError, Loading, toast } from '../ui/parts';

const t = m.settings;
const ROLES: readonly AppRole[] = ['caregiver', 'patient'];

function InviteForm({ p }: { p: Patient }) {
  const invite = useCreateInvite(p.id);
  const [role, setRole] = useState<AppRole>('caregiver');
  const [relation, setRelation] = useState('');
  const [link, setLink] = useState<InviteLink | null>(null);

  if (link) {
    const expires = new Date(link.expiresAt);
    const copy = () => navigator.clipboard.writeText(link.url).then(() => toast(t.copied), (err: unknown) => console.warn('clipboard', err));
    return (
      <div className="invite-link">
        <p className="small">{t.inviteReady}</p>
        <input readOnly value={link.url} aria-label={t.inviteTitle} onFocus={(e) => e.target.select()} />
        <p className="muted small">{t.inviteExpires(`${m.labels.weekdayShort[weekday(dateKey(expires))]} ${fmtTime(expires)}`)}</p>
        <div className="grid2">
          <button type="button" className="btn outline" onClick={() => void copy()}>{t.copy}</button>
          <a className="btn primary" href={`https://line.me/R/msg/text/?${encodeURIComponent(link.url)}`} target="_blank" rel="noreferrer">{t.shareLine}</a>
        </div>
      </div>
    );
  }
  return (
    <form className="form" onSubmit={(e) => {
      e.preventDefault();
      invite.mutate({ role, relation: relation.trim() || undefined }, { onSuccess: setLink });
    }}>
      <div className="field">
        <span>{t.inviteAs}</span>
        <div className="grid2">
          {ROLES.map((r) => (
            <button key={r} type="button" className={`toggle ${role === r ? 'on' : ''}`} aria-pressed={role === r} onClick={() => setRole(r)}>{m.labels.role[r]}</button>
          ))}
        </div>
      </div>
      <label>{t.relation}<input value={relation} maxLength={40} onChange={(e) => setRelation(e.target.value)} placeholder={t.relationPlaceholder} /></label>
      {invite.error && <p className="danger small" role="alert">{invite.error.message}</p>}
      <button type="submit" className="btn primary block" disabled={invite.isPending}>{t.createInvite}</button>
    </form>
  );
}

/** FR-AUTH-4: a teammate without LINE gets a one-time link from another caregiver, handed over in person or by chat. */
function ResetLink({ p, x }: { p: Patient; x: Member }) {
  const make = useMemberResetLink(p.id);
  if (!make.data) {
    return (
      <>
        <button type="button" className="link" disabled={make.isPending} onClick={() => make.mutate(x.userId)}>{t.resetLink}</button>
        {make.error && <p className="danger small" role="alert">{make.error.message}</p>}
      </>
    );
  }
  return (
    <div className="invite-link">
      <p className="small">{t.resetReady(x.displayName)}</p>
      <input readOnly value={make.data.url} aria-label={t.resetLink} onFocus={(e) => e.target.select()} />
    </div>
  );
}

function MemberRow({ p, x, manage }: { p: Patient; x: Member; manage: boolean }) {
  const remove = useRemoveMember(p.id);
  const keyFor = usePressKeys();
  const press = () => {
    if (!window.confirm(t.removeConfirm(x.displayName))) return;
    remove.mutate({ userId: x.userId, key: keyFor(x.userId) }, { onSuccess: () => toast(t.removed(x.displayName)) });
  };
  return (
    <li>
      <Avatar initial={Array.from(x.displayName)[0] ?? '?'} tone={x.role === 'patient' ? 'peach' : 'mint'} />
      <div className="grow">
        <p className="strong">{x.displayName}{x.isMe ? m.common.you : ''}{x.relation ? <span className="muted"> · {x.relation}</span> : null}</p>
        <p className="muted small">{m.labels.role[x.role]} · {m.labels.roleRights[x.role]}</p>
        {remove.error && <p className="danger small" role="alert">{remove.error.message}</p>}
        {manage && !x.isMe && <ResetLink p={p} x={x} />}
      </div>
      {manage && <button type="button" className="link danger" disabled={remove.isPending} onClick={press}>{t.remove}</button>}
    </li>
  );
}

export function Members({ p }: { p: Patient }) {
  const q = useMembers(p.id);
  const [inviting, setInviting] = useState(false);
  const manage = can(p.myRole, 'manage_members');
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError message={q.error.message} onRetry={() => void q.refetch()} />;
  return (
    <ul className="card members">
      {q.data.items.map((x) => <MemberRow key={x.userId} p={p} x={x} manage={manage} />)}
      {q.data.lineGroup && <li className="muted small">{t.lineGroup(q.data.lineGroup.name)}</li>}
      {manage && (
        <li className="block">
          {inviting ? <InviteForm p={p} /> : <button type="button" className="link" onClick={() => setInviting(true)}>{t.invite}</button>}
        </li>
      )}
    </ul>
  );
}
