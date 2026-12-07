/** `#/reset/<token>`: set a new password from a reset link (FR-AUTH-4). Works signed out. */
import { useState, type FormEvent } from 'react';
import { PasswordResetBodySchema, PASSWORD_MIN } from '@yajai/contract';
import { useResetPassword } from '../api/hooks';
import { m } from '../messages';
import { go } from '../router';
import { toast } from '../ui/parts';

const t = m.reset;

export function ResetPassword({ token }: { token: string }) {
  const reset = useResetPassword();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const body = PasswordResetBodySchema.safeParse({ token, password });
  const mismatch = again.length > 0 && again !== password;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!body.success || mismatch || reset.isPending) return;
    reset.mutate(body.data, { onSuccess: () => { toast(t.done); go('/'); } });
  };

  return (
    <main className="auth">
      <form className="card form" onSubmit={submit}>
        <p className="eyebrow">{m.auth.eyebrow}</p>
        <h1>{t.title}</h1>
        <label className="field">
          <span>{t.password}</span>
          <input type="password" value={password} autoComplete="new-password" minLength={PASSWORD_MIN}
            onChange={(e) => setPassword(e.target.value)} required />
          <small className="muted">{m.auth.passwordHint}</small>
        </label>
        <label className="field">
          <span>{t.again}</span>
          <input type="password" value={again} autoComplete="new-password" onChange={(e) => setAgain(e.target.value)} required />
        </label>
        {mismatch && <p className="danger small" role="alert">{t.mismatch}</p>}
        {reset.error && <p className="danger small" role="alert">{reset.error.message}</p>}
        <p className="muted small">{t.note}</p>
        <button type="submit" className="btn primary block" disabled={!body.success || mismatch || again.length === 0 || reset.isPending}>
          {reset.isPending ? m.common.loading : t.submit}
        </button>
      </form>
    </main>
  );
}
