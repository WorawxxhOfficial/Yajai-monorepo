/** /api/v1/auth/* (FR-AUTH-1…4). */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AuthConfigSchema, LoginBodySchema, MeSchema, OkSchema, PasswordResetBodySchema, PasswordResetRequestBodySchema, RegisterBodySchema,
} from '@yajai/contract';
import { deleteSession } from '../db/repositories/users';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { clearFlowCookie, flowFromCookie, newFlow, setFlowCookie } from '../http/oidcFlow';
import { clearSessionCookie, requireUser, sessionToken, startSession, tokenHash } from '../http/session';
import { GoogleLoginError } from '../oidc/google';
import { login, meDto, register } from '../services/auth';
import { userForGoogle } from '../services/googleLogin';
import { requestReset, resetPassword } from '../services/passwordReset';

export const authRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  app.post('/auth/register', { schema: { body: RegisterBodySchema, response: { 201: MeSchema } } }, async (req, reply) => {
    const user = await register(deps, req.body);
    await startSession(deps, reply, user.id);
    return reply.status(201).send(await meDto(deps, user));
  });

  app.post('/auth/login', { schema: { body: LoginBodySchema, response: { 200: MeSchema } } }, async (req, reply) => {
    const user = await login(deps, req.body);
    await startSession(deps, reply, user.id);
    return meDto(deps, user);
  });

  app.post('/auth/logout', { schema: { response: { 200: OkSchema } } }, async (req, reply) => {
    const token = sessionToken(req);
    if (token) await deleteSession(deps.database.db, tokenHash(deps.env.SESSION_SECRET, token));
    clearSessionCookie(deps, reply);
    return { ok: true as const };
  });

  app.get('/auth/me', { schema: { response: { 200: MeSchema } } }, async (req) => meDto(deps, await requireUser(deps, req)));

  // Same answer whether or not the email exists or has LINE linked (FR-AUTH-1, FR-AUTH-4).
  app.post('/auth/password-reset/request', { schema: { body: PasswordResetRequestBodySchema, response: { 200: OkSchema } } }, async (req) => {
    await requestReset(deps, req.body.email, req.log);
    return { ok: true as const };
  });

  app.post('/auth/password-reset', { schema: { body: PasswordResetBodySchema, response: { 200: OkSchema } } }, async (req) => {
    await resetPassword(deps, req.body);
    return { ok: true as const };
  });

  app.get('/auth/config', { schema: { response: { 200: AuthConfigSchema } } }, async () => ({ google: deps.google !== null }));

  // Google sign-in (FR-AUTH-2). Both answers are browser redirects, so failures go back to the app, not JSON.
  app.get('/auth/google/start', async (_req, reply) => {
    if (!deps.google) throw new AppError('NOT_FOUND');
    const flow = newFlow();
    setFlowCookie(deps, reply, flow);
    return reply.redirect(deps.google.authUrl(flow));
  });

  app.get('/auth/google/callback', { schema: { querystring: GoogleCallbackQuerySchema } }, async (req, reply) => {
    const google = deps.google;
    if (!google) throw new AppError('NOT_FOUND');
    const flow = flowFromCookie(req);
    clearFlowCookie(deps, reply);
    const base = deps.env.PUBLIC_URL.replace(/\/$/, '');
    const { code, state, error } = req.query;
    if (error || !code || !flow || state !== flow.state) {
      req.log.warn({ googleError: error ?? null, hasFlow: flow !== null }, 'google sign-in refused');
      return reply.redirect(`${base}/#/?login=google-failed`);
    }
    try {
      const user = await userForGoogle(deps, await google.exchange(code, flow, deps.clock.now()));
      await startSession(deps, reply, user.id);
      return reply.redirect(`${base}/#/`);
    } catch (err) {
      if (!(err instanceof GoogleLoginError)) throw err;
      req.log.warn({ reason: err.message }, 'google sign-in failed');
      return reply.redirect(`${base}/#/?login=google-failed`);
    }
  });
};

const GoogleCallbackQuerySchema = z.object({
  code: z.string().max(2000).optional(),
  state: z.string().max(200).optional(),
  error: z.string().max(200).optional(),
});
