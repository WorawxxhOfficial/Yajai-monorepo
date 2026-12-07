/** Settings › the patient's details (FR-ONB-2) and deleting the patient with the name typed again (FR-SET-5). */
import { useState, type FormEvent } from 'react';
import { UpdatePatientBodySchema, type Patient } from '@yajai/contract';
import { can } from '@yajai/domain';
import { useDeletePatient, useUpdatePatient } from '../api/hooks';
import { usePressKeys } from '../api/pressKey';
import { m } from '../messages';
import { go } from '../router';
import { toast } from '../ui/parts';

const t = m.settings;
const a = m.addPatient;
/** An emptied optional field clears the value on the server. */
const nullable = (v: string) => (v.trim() === '' ? null : v.trim());

export function Profile({ p }: { p: Patient }) {
  const update = useUpdatePatient(p.id);
  const keyFor = usePressKeys();
  const [name, setName] = useState(p.displayName);
  const [age, setAge] = useState(p.age === null ? '' : String(p.age));
  const [phone, setPhone] = useState(p.phone ?? '');
  const [healthNote, setHealthNote] = useState(p.healthNote ?? '');
  const editable = can(p.myRole, 'edit_settings');
  const body = UpdatePatientBodySchema.safeParse({
    displayName: name, age: age === '' ? null : Number(age), phone: nullable(phone), healthNote: nullable(healthNote),
  });
  const changed = name !== p.displayName || age !== (p.age === null ? '' : String(p.age)) || phone !== (p.phone ?? '') || healthNote !== (p.healthNote ?? '');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!body.success || update.isPending) return;
    update.mutate({ body: body.data, key: keyFor(body.data) }, { onSuccess: () => toast(t.profileSaved) });
  };

  return (
    <form className="card form" onSubmit={submit}>
      <label className="field"><span>{a.name}</span>
        <input value={name} maxLength={60} disabled={!editable} onChange={(e) => setName(e.target.value)} required />
      </label>
      <div className="grid2">
        <label className="field"><span>{a.age}</span>
          <input type="number" inputMode="numeric" min={0} max={130} value={age} disabled={!editable} onChange={(e) => setAge(e.target.value)} />
        </label>
        <label className="field"><span>{a.phone}</span>
          <input type="tel" maxLength={20} value={phone} disabled={!editable} onChange={(e) => setPhone(e.target.value)} />
        </label>
      </div>
      <label className="field"><span>{a.healthNote}</span>
        <textarea rows={2} maxLength={1000} value={healthNote} disabled={!editable} onChange={(e) => setHealthNote(e.target.value)} />
        <small className="muted">{a.healthNoteHint}</small>
      </label>
      {update.error && <p className="danger small" role="alert">{update.error.message}</p>}
      {editable && (
        <button type="submit" className="btn primary block" disabled={!changed || !body.success || update.isPending}>
          {update.isPending ? m.common.loading : m.common.save}
        </button>
      )}
    </form>
  );
}

export function DeletePatient({ p }: { p: Patient }) {
  const del = useDeletePatient(p.id);
  const keyFor = usePressKeys();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  if (!can(p.myRole, 'delete_patient')) return null;
  if (!open) {
    return <button type="button" className="btn danger-outline block" onClick={() => setOpen(true)}>{t.deleteStart}</button>;
  }
  const matches = typed.trim() === p.displayName;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!matches || del.isPending) return;
    del.mutate({ confirmName: typed.trim(), key: keyFor({ delete: p.id }) }, { onSuccess: () => { toast(t.deleted(p.displayName)); go('/'); } });
  };
  return (
    <form className="card form danger-zone" onSubmit={submit}>
      <p className="small">{t.deleteBody(p.displayName)}</p>
      <label className="field"><span>{t.deleteType(p.displayName)}</span>
        <input value={typed} maxLength={60} autoComplete="off" onChange={(e) => setTyped(e.target.value)} required />
      </label>
      {del.error && <p className="danger small" role="alert">{del.error.message}</p>}
      <div className="grid2">
        <button type="button" className="btn outline" onClick={() => { setOpen(false); setTyped(''); }}>{m.common.cancel}</button>
        <button type="submit" className="btn danger" disabled={!matches || del.isPending}>{t.deleteConfirm}</button>
      </div>
    </form>
  );
}
