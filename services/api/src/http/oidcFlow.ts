/**
 * The state, nonce and PKCE verifier of one Google sign-in (FR-AUTH-2), kept in an HttpOnly cookie for
 * 10 minutes between `/auth/google/start` and the callback. The callback's `state` must match it (CSRF).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { newToken } from '../crypto';
import type { Deps } from '../deps';
import type { OidcFlow } from '../oidc/google';

export const OIDC_COOKIE = 'yajai_oidc';
const PATH = '/api/v1/auth/google';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const newFlow = (): OidcFlow => ({ state: newToken(), nonce: newToken(), verifier: newToken() });

const options = (deps: Deps) => ({
  path: PATH, httpOnly: true, secure: deps.env.PUBLIC_URL.startsWith('https://'), sameSite: 'lax' as const,
});

export function setFlowCookie(deps: Deps, reply: FastifyReply, f: OidcFlow): void {
  reply.setCookie(OIDC_COOKIE, `${f.state}.${f.nonce}.${f.verifier}`, { ...options(deps), maxAge: 10 * 60 });
}

export function clearFlowCookie(deps: Deps, reply: FastifyReply): void {
  reply.clearCookie(OIDC_COOKIE, { ...options(deps), maxAge: 0 });
}

/** The flow from the cookie, or null when it is missing, expired or malformed. */
export function flowFromCookie(req: FastifyRequest): OidcFlow | null {
  const parts = (req.cookies[OIDC_COOKIE] ?? '').split('.');
  if (parts.length !== 3 || !parts.every((p) => TOKEN.test(p))) return null;
  const [state = '', nonce = '', verifier = ''] = parts;
  return { state, nonce, verifier };
}
