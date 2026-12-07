/**
 * Pairing a device (FR-PAIR-1…3): the sticker QR opens this screen with the id and code filled in; after the
 * code check the device blinks and waits 60 s for its button.
 */
import { useEffect, useState } from 'react';
import { ClaimCodeSchema, DeviceIdSchema, type Pairing, type Patient } from '@yajai/contract';
import { can } from '@yajai/domain';
import { useClaimDevice, useDevicePaired, usePairing, usePatients } from '../api/hooks';
import { m } from '../messages';
import { go } from '../router';
import { LoadError, Loading, TopBar, toast } from '../ui/parts';

const t = m.pair;

/** Whole seconds until `iso`, ticking once a second. */
function useSecondsLeft(iso: string): number {
  const left = () => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 1000));
  const [n, setN] = useState(left);
  useEffect(() => {
    const id = window.setInterval(() => setN(left()), 1000);
    return () => window.clearInterval(id);
  });
  return n;
}

interface WaitingProps { pairing: Pairing; patientId: string; onRetry: () => void; onDone: (patientId: string) => void }

function Waiting({ pairing, patientId, onRetry, onDone }: WaitingProps) {
  const q = usePairing(pairing.id);
  const status = q.data?.status ?? pairing.status;
  const seconds = useSecondsLeft(pairing.expiresAt);
  const expired = status === 'expired' || (status === 'waiting' && seconds === 0);
  const paired = useDevicePaired(patientId);

  useEffect(() => {
    if (status !== 'confirmed') return;
    paired();
    toast(t.done);
    onDone(patientId);
  }, [status, patientId, paired, onDone]);

  if (expired) {
    return (
      <section className="card center">
        <p className="danger strong" role="alert">{t.expired}</p>
        <button type="button" className="btn primary block" onClick={onRetry}>{t.retry}</button>
      </section>
    );
  }
  return (
    <section className="card center" aria-live="polite">
      <p className="dish-num countdown" aria-hidden="true">{seconds}</p>
      <p className="strong">{t.pressTitle}</p>
      <p className="muted">{t.pressBody}</p>
      <p className="small">{t.secondsLeft(seconds)}</p>
      {q.error && <p className="danger small" role="alert">{q.error.message}</p>}
    </section>
  );
}

interface PairFormProps { patients: Patient[]; deviceId: string; code: string; onDone: (patientId: string) => void }

/** The claim form and the wait for the device button; onboarding step 2 uses it too (FR-ONB-3). */
export function PairForm({ patients, deviceId, code, onDone }: PairFormProps) {
  const [pid, setPid] = useState(patients[0]?.id ?? '');
  const [id, setId] = useState(deviceId);
  const [claimCode, setClaimCode] = useState(code);
  const claim = useClaimDevice();
  const valid = DeviceIdSchema.safeParse(id.trim().toUpperCase()).success && ClaimCodeSchema.safeParse(claimCode.trim().toUpperCase()).success;

  if (claim.data) return <Waiting pairing={claim.data} patientId={pid} onRetry={() => claim.reset()} onDone={onDone} />;
  const submit = () => claim.mutate({ deviceId: id.trim().toUpperCase(), claimCode: claimCode.trim().toUpperCase(), patientId: pid });
  return (
    <form className="card form" onSubmit={(e) => { e.preventDefault(); if (valid && !claim.isPending) submit(); }}>
      <p className="muted">{t.intro}</p>
      {patients.length > 1 && (
        <label>{t.patient}
          <select value={pid} onChange={(e) => setPid(e.target.value)}>
            {patients.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
          </select>
        </label>
      )}
      <label>{t.deviceId}
        <input value={id} onChange={(e) => setId(e.target.value)} placeholder={t.deviceIdPlaceholder} autoCapitalize="characters" required />
      </label>
      <label>{t.code}
        <input value={claimCode} onChange={(e) => setClaimCode(e.target.value)} placeholder={t.codePlaceholder} autoCapitalize="characters" required />
      </label>
      {claim.error && <p className="danger small" role="alert">{claim.error.message}</p>}
      <button type="submit" className="btn primary block" disabled={!valid || claim.isPending}>{t.submit}</button>
    </form>
  );
}

const toSettings = (patientId: string) => go(`/settings/${patientId}`);

export function Pair({ deviceId, code }: { deviceId: string; code: string }) {
  const q = usePatients();
  return (
    <div className="screen">
      <TopBar title={t.title} />
      {q.isPending && <Loading />}
      {q.isError && <LoadError message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data && (() => {
        const mine = q.data.filter((p) => can(p.myRole, 'pair_device'));
        return mine.length === 0
          ? <p className="card muted">{t.noPatient}</p>
          : <PairForm patients={mine} deviceId={deviceId} code={code} onDone={toSettings} />;
      })()}
    </div>
  );
}
