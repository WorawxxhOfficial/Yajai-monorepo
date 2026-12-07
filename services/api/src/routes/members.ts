/** Team members and invite links (FR-SET-1, BRD 9.2). */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  AcceptInviteResponseSchema, CreateInviteBodySchema, InviteParamsSchema, InviteSchema, MemberParamsSchema,
  MembersResponseSchema, OkSchema, PasswordResetLinkSchema, PatientParamsSchema,
} from '@yajai/contract';
import type { Deps } from '../deps';
import { requireAccess } from '../http/access';
import { idempotent } from '../http/idempotency';
import { requireUser } from '../http/session';
import { acceptInvite, createInvite, membersOf, removeMember } from '../services/members';
import { teammateResetLink } from '../services/passwordReset';

export const memberRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  app.get('/patients/:id/members', { schema: { params: PatientParamsSchema, response: { 200: MembersResponseSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    await requireAccess(deps.database.db, user.id, req.params.id, 'view');
    return membersOf(deps.database.db, req.params.id, user.id);
  });

  app.post('/patients/:id/invites', {
    schema: { params: PatientParamsSchema, body: CreateInviteBodySchema, response: { 201: InviteSchema } },
  }, async (req, reply) => {
    const user = await requireUser(deps, req);
    // Not `idempotent`: a replay store would keep the invite token in plain text. A double press only makes a
    // second link, which expires on its own.
    const body = await deps.database.db.transaction(async (tx) => {
      await requireAccess(tx, user.id, req.params.id, 'manage_members');
      return createInvite(deps, tx, { patientId: req.params.id, userId: user.id, body: req.body });
    });
    return reply.status(201).send(body);
  });

  app.post('/invites/:token/accept', {
    schema: { params: InviteParamsSchema, response: { 200: AcceptInviteResponseSchema } },
  }, async (req) => {
    const user = await requireUser(deps, req);
    return idempotent(deps, req, user.id, 200, (tx) => acceptInvite(deps, tx, user.id, req.params.token));
  });

  app.delete('/patients/:id/members/:userId', { schema: { params: MemberParamsSchema, response: { 200: OkSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return idempotent(deps, req, user.id, 200, async (tx) => {
      await requireAccess(tx, user.id, req.params.id, 'manage_members');
      await removeMember(deps, tx, { patientId: req.params.id, actorId: user.id, userId: req.params.userId });
      return { ok: true as const };
    });
  });

  // Not `idempotent`: a replay store would keep the link in plain text (as with invites).
  app.post('/patients/:id/members/:userId/password-reset', {
    schema: { params: MemberParamsSchema, response: { 201: PasswordResetLinkSchema } },
  }, async (req, reply) => {
    const user = await requireUser(deps, req);
    const link = await deps.database.db.transaction(async (tx) => {
      await requireAccess(tx, user.id, req.params.id, 'manage_members');
      return teammateResetLink(deps, tx, user.id, req.params.id, req.params.userId);
    });
    return reply.status(201).send(link);
  });
};
