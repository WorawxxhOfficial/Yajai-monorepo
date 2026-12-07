/** Settings parts for LINE linking (FR-LINE-1…3, FR-LINE-7) and push on this browser (FR-PUSH-1, FR-PUSH-2). */
import type { LinkCodeResponse, Patient } from '@yajai/contract';
import { can, fmtTime } from '@yajai/domain';
import type { LineCodeTarget } from '../api/client';
import {
  useDisablePush, useEnablePush, useLineLinkCode, useLineStatus, usePushState, useUnlinkLineGroup,
} from '../api/hooks';
import { usePressKeys } from '../api/pressKey';
import { m } from '../messages';
import { LoadError, Loading, toast } from '../ui/parts';

const t = m.line;

/** How often the status is checked while a code waits to be typed in LINE. */
const CODE_WAIT_MS = 3000;

function CodePanel({ c, patientId, group, onClose }: { c: LinkCodeResponse; patientId: string; group: boolean; onClose: () => void }) {
  useLineStatus(patientId, CODE_WAIT_MS);
  return (
    <div className="codepanel" role="region" aria-label={t.codeTitle}>
      <ol className="steps">
        <li>
          {group ? t.stepAddGroup : t.stepAdd}
          {c.botBasicId && (
            <> · <a href={`https://line.me/R/ti/p/${encodeURIComponent(c.botBasicId)}`} target="_blank" rel="noreferrer">{t.addFriend} {c.botBasicId}</a></>
          )}
        </li>
        <li>{t.stepType}<span className="big code" data-testid="link-code">{c.instruction}</span></li>
      </ol>
      <p className="muted small">{t.expires(fmtTime(new Date(c.expiresAt)))}</p>
      <button type="button" className="link" onClick={onClose}>{t.close}</button>
    </div>
  );
}

interface RowProps { patientId: string; label: string; linked: boolean; target: LineCodeTarget | null; canLink: boolean; extra?: React.ReactNode }

function LinkRow({ patientId, label, linked, target, canLink, extra }: RowProps) {
  const code = useLineLinkCode();
  return (
    <div className="linkrow">
      <div className="row between">
        <span><span className="strong block">{label}</span>
          <span className={`small ${linked ? 'ok-text' : 'muted'}`}>{linked ? t.linked : t.notLinked}</span></span>
        {canLink && !linked && (
          <button type="button" className="btn outline" disabled={code.isPending} onClick={() => code.mutate(target)}>{t.getCode}</button>
        )}
        {extra}
      </div>
      {code.error && <p className="danger small" role="alert">{code.error.message}</p>}
      {code.data && !linked && <CodePanel c={code.data} patientId={patientId} group={target?.purpose === 'group'} onClose={() => code.reset()} />}
    </div>
  );
}

export function LineLinks({ p }: { p: Patient }) {
  const q = useLineStatus(p.id);
  const unlink = useUnlinkLineGroup(p.id);
  const keyFor = usePressKeys();
  const manage = can(p.myRole, 'edit_settings');
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError message={q.error.message} onRetry={() => void q.refetch()} />;
  const s = q.data;
  const drop = () => {
    if (!window.confirm(t.unlinkConfirm)) return;
    unlink.mutate(keyFor({ unlinkGroup: p.id }), { onSuccess: () => toast(t.unlinked) });
  };
  return (
    <section className="card">
      {!s.botBasicId && <p className="muted small">{t.off}</p>}
      <LinkRow patientId={p.id} label={t.me} linked={s.meLinked} target={null} canLink={Boolean(s.botBasicId)} />
      <LinkRow patientId={p.id} label={t.patient(p.displayName)} linked={s.patientLinked} target={{ patientId: p.id, purpose: 'patient' }} canLink={manage && Boolean(s.botBasicId)} />
      <LinkRow
        patientId={p.id} label={s.groupName ? `${t.group} · ${s.groupName}` : t.group} linked={s.groupLinked} target={{ patientId: p.id, purpose: 'group' }}
        canLink={manage && Boolean(s.botBasicId)}
        extra={manage && s.groupLinked ? <button type="button" className="link danger" disabled={unlink.isPending} onClick={drop}>{t.unlinkGroup}</button> : null}
      />
      {unlink.error && <p className="danger small" role="alert">{unlink.error.message}</p>}
    </section>
  );
}

const P = m.push;

export function PushToggle() {
  const q = usePushState();
  const enable = useEnablePush();
  const disable = useDisablePush();
  const keyFor = usePressKeys();
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError message={q.error.message} onRetry={() => void q.refetch()} />;
  const { vapidKey, support, endpoint } = q.data;
  const busy = enable.isPending || disable.isPending;
  let body: React.ReactNode;
  if (!vapidKey) body = <p className="muted small">{P.off}</p>;
  else if (support === 'needs_install') body = <p className="small">{P.needsInstall}</p>;
  else if (support === 'unsupported') body = <p className="muted small">{P.unsupported}</p>;
  else if (support === 'denied') body = <p className="muted small">{P.deniedHelp}</p>;
  else if (endpoint) {
    body = (
      <div className="row between">
        <span className="ok-text strong">{P.on}</span>
        <button type="button" className="link danger" disabled={busy}
          onClick={() => disable.mutate(keyFor({ disablePush: endpoint }), { onSuccess: () => toast(P.disabled) })}>{P.disable}</button>
      </div>
    );
  } else {
    body = (
      <button type="button" className="btn primary block" disabled={busy}
        onClick={() => enable.mutate({ vapidKey, key: crypto.randomUUID() }, { onSuccess: () => toast(P.enabled) })}>{P.enable}</button>
    );
  }
  return (
    <section className="card">
      <p className="muted small">{P.hint}</p>
      {body}
      {(enable.error ?? disable.error) && <p className="danger small" role="alert">{(enable.error ?? disable.error)?.message}</p>}
    </section>
  );
}
