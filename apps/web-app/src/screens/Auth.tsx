/** Sign in and register with email + password (FR-AUTH-1). Google sign-in arrives in phase 5. */
import { useState, type FormEvent } from 'react';
import { LoginBodySchema, PASSWORD_MIN, RegisterBodySchema } from '@yajai/contract';
import { useLogin, useRegister } from '../api/hooks';
import { m } from '../messages';

export function Auth() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [invalid, setInvalid] = useState(false);
  const login = useLogin();
  const register = useRegister();
  const isRegister = mode === 'register';
  const action = isRegister ? register : login;
  const a = m.auth;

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

  return (
    <main className="auth">
      <form className="card form" onSubmit={submit}>
        <p className="eyebrow">{a.eyebrow}</p>
        <h1>{isRegister ? a.registerTitle : a.loginTitle}</h1>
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
        <button type="button" className="link center block" onClick={() => { setMode(isRegister ? 'login' : 'register'); action.reset(); setInvalid(false); }}>
          {isRegister ? a.toLogin : a.toRegister}
        </button>
      </form>
    </main>
  );
}
