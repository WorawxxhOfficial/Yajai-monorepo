/**
 * Google sign-in (FR-AUTH-2): OpenID Connect authorization code flow with PKCE. The ID token comes straight
 * from Google's token endpoint over TLS, so its signature check may be skipped (OIDC Core 3.1.3.7 step 6);
 * issuer, audience, expiry and nonce are still checked. Routes use the `GoogleOidc` interface only.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

/** What the app keeps from a Google account. `email` is set only when Google says it is verified. */
export interface GoogleIdentity { sub: string; email: string | null; name: string }

/** One sign-in attempt; kept in a short-lived HttpOnly cookie between `start` and `callback`. */
export interface OidcFlow { state: string; nonce: string; verifier: string }

export interface GoogleOidc {
  authUrl: (flow: OidcFlow) => string;
  /** throws `GoogleLoginError` when Google refuses the code or the ID token does not check out */
  exchange: (code: string, flow: OidcFlow, now: Date) => Promise<GoogleIdentity>;
}

export class GoogleLoginError extends Error {}

export type FetchFn = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) =>
  Promise<{ status: number; text: () => Promise<string> }>;

export const pkceChallenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

const TokenResponseSchema = z.object({ id_token: z.string().min(1) });
const ClaimsSchema = z.object({
  iss: z.string(),
  aud: z.string(),
  sub: z.string().min(1).max(255),
  exp: z.number(),
  nonce: z.string().optional(),
  email: z.string().optional(),
  email_verified: z.boolean().optional(),
  name: z.string().optional(),
});

function decodeClaims(idToken: string): z.infer<typeof ClaimsSchema> {
  const payload = idToken.split('.')[1];
  if (payload === undefined) throw new GoogleLoginError('id_token is not a JWT');
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch (err) {
    throw new GoogleLoginError(`id_token payload is not JSON: ${String(err)}`);
  }
  const claims = ClaimsSchema.safeParse(json);
  if (!claims.success) throw new GoogleLoginError(`id_token claims: ${claims.error.message}`);
  return claims.data;
}

export interface GoogleConfig { clientId: string; clientSecret: string; redirectUri: string }

export class LiveGoogleOidc implements GoogleOidc {
  constructor(private readonly config: GoogleConfig, private readonly fetchFn: FetchFn) {}

  authUrl(flow: OidcFlow): string {
    const q = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: pkceChallenge(flow.verifier),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return `${GOOGLE_AUTH_URL}?${q.toString()}`;
  }

  async exchange(code: string, flow: OidcFlow, now: Date): Promise<GoogleIdentity> {
    const res = await this.fetchFn(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: this.config.clientId, client_secret: this.config.clientSecret,
        redirect_uri: this.config.redirectUri, grant_type: 'authorization_code', code_verifier: flow.verifier,
      }).toString(),
    });
    const text = await res.text();
    if (res.status !== 200) throw new GoogleLoginError(`token endpoint answered ${res.status}: ${text.slice(0, 200)}`);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch (err) {
      throw new GoogleLoginError(`token response is not JSON: ${String(err)}`);
    }
    const token = TokenResponseSchema.safeParse(body);
    if (!token.success) throw new GoogleLoginError('token response has no id_token');
    const c = decodeClaims(token.data.id_token);
    if (!ISSUERS.includes(c.iss)) throw new GoogleLoginError(`unexpected issuer ${c.iss}`);
    if (c.aud !== this.config.clientId) throw new GoogleLoginError('id_token is for another client');
    if (c.exp * 1000 <= now.getTime()) throw new GoogleLoginError('id_token expired');
    if (c.nonce !== flow.nonce) throw new GoogleLoginError('nonce mismatch');
    const email = c.email && c.email_verified === true ? c.email.toLowerCase() : null;
    return { sub: c.sub, email, name: (c.name ?? '').trim().slice(0, 60) || (email?.split('@')[0] ?? 'ผู้ใช้ Google') };
  }
}
