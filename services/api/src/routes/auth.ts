/** /api/v1/auth/* (FR-AUTH-1, FR-AUTH-3). */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { LoginBodySchema, MeSchema, OkSchema, RegisterBodySchema } from '@yajai/contract';
import { deleteSession } from '../db/repositories/users';
import type { Deps } from '../deps';
import { clearSessionCookie, requireUser, sessionToken, startSession, tokenHash } from '../http/session';
import { login, meDto, register } from '../services/auth';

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
};
