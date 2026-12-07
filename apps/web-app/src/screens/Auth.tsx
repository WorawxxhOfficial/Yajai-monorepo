/**
 * Sign in and register (FR-AUTH-1), Google sign-in when the server has it (FR-AUTH-2), and "ลืมรหัสผ่าน"
 * (FR-AUTH-4: the link goes over LINE; the answer is the same whether or not the account exists).
 */
import { useState, type FormEvent } from 'react';
import { API_PREFIX, LoginBodySchema, PASSWORD_MIN, PasswordResetRequestBodySchema, RegisterBodySchema } from '@yajai/contract';
import { useAuthConfig, useLogin, useRegister, useRequestPasswordReset } from '../api/hooks';
import { m } from '../messages';

const a = m.auth;
type Mode = 'login' | 'register' | 'forgot';

/** The API sends a failed Google sign-in back to `#/?login=google-failed`. */
const googleFailed = () => new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('login') === 'google-failed';

function Forgot({ email, setEmail, onBack }: { email: string; setEmail: (v: string) => void; onBack: () => void }) {
  const request = useRequestPasswordReset();
  const body = PasswordResetRequestBodySchema.safeParse({ email });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (body.success && !request.isPending) request.mutate(body.data.email);
  };
  return (
    <form className="card form" onSubmit={submit}>
      <p className="eyebrow">{a.eyebrow}</p>
      <h1>{a.forgotTitle}</h1>
      <p className="muted small">{a.forgotBody}</p>
      <label className="field">
        <span>{a.email}</span>
        <input type="email" value={email} maxLength={254} autoComplete="email" onChange={(e) => setEmail(e.target.value)} required />
      </label>
      {request.isSuccess && <p className="ok-text small" role="status">{a.forgotSent}</p>}
      {request.error && <p className="danger small" role="alert">{request.error.message}</p>}
      <button type="submit" className="btn primary block" disabled={!body.success || request.isPending}>
        {request.isPending ? m.common.loading : a.forgotSend}
      </button>
      <button type="button" className="link center block" onClick={onBack}>{a.toLoginFromForgot}</button>
    </form>
  );
}

function GoogleButton() {
  const config = useAuthConfig();
  if (!config.data?.google) return null;
  return (
    <>
      <p className="muted small center">{a.or}</p>
      <a className="btn outline block" href={`${API_PREFIX}/auth/google/start`}>{a.google}</a>
    </>
  );
}

export function Auth() {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [invalid, setInvalid] = useState(false);
  const login = useLogin();
  const register = useRegister();
  const isRegister = mode === 'register';
  const action = isRegister ? register : login;

  if (mode === 'forgot') return <main className="auth"><Forgot email={email} setEmail={setEmail} onBack={() => setMode('login')} /></main>;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (action.isPending) return;
    if (isRegister) {
      const body = RegisterBodySchema.safeParse({ email, password, displayName });
      setInvalid(!body.success);
      if (body.success) register.mutate(body.data);
      return;
    }
    const body = LoginBodySchema.safeParse({ email, password });
    setInvalid(!body.success);
    if (body.success) login.mutate(body.data);
  };
  const switchMode = (next: Mode) => { setMode(next); action.reset(); setInvalid(false); };

  return (
    <main className="auth">
      <form className="card form" onSubmit={submit}>
        <p className="eyebrow">{a.eyebrow}</p>
        <h1>{isRegister ? a.registerTitle : a.loginTitle}</h1>
        {googleFailed() && !action.isSuccess && <p className="danger small" role="alert">{a.googleFailed}</p>}
        {isRegister && (
          <label className="field">
            <span>{a.displayName}</span>
            <input value={displayName} maxLength={60} placeholder={a.displayNamePlaceholder} autoComplete="nickname"
              onChange={(e) => setDisplayName(e.target.value)} required />
          </label>
        )}
        <label className="field">
          <span>{a.email}</span>
          <input type="email" value={email} maxLength={254} autoComplete="email" onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>{a.password}</span>
          <input type="password" value={password} autoComplete={isRegister ? 'new-password' : 'current-password'}
            minLength={isRegister ? PASSWORD_MIN : 1} onChange={(e) => setPassword(e.target.value)} required />
          {isRegister && <small className="muted">{a.passwordHint}</small>}
        </label>
        {invalid && <p className="danger small" role="alert">{a.invalid}</p>}
        {!invalid && action.error && <p className="danger small" role="alert">{action.error.message}</p>}
        <button type="submit" className="btn primary block" disabled={action.isPending}>
          {action.isPending ? m.common.loading : isRegister ? a.register : a.login}
        </button>
        {!isRegister && <button type="button" className="link center block" onClick={() => switchMode('forgot')}>{a.forgot}</button>}
        <GoogleButton />
        <button type="button" className="link center block" onClick={() => switchMode(isRegister ? 'login' : 'register')}>
          {isRegister ? a.toLogin : a.toRegister}
        </button>
      </form>
    </main>
  );
}
