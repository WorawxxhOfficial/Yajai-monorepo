/** LINE linking from the app (FR-LINE-1…3, FR-LINE-7, BRD 9.2). The webhook lives in `lineWebhook.ts`. */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { LineStatusSchema, LinkCodeBodySchema, LinkCodeResponseSchema, OkSchema, PatientParamsSchema } from '@yajai/contract';
import type { Deps } from '../deps';
import { requireAccess } from '../http/access';
import { idempotent } from '../http/idempotency';
import { requireUser } from '../http/session';
import { issueLinkCode, lineStatus, unlinkGroup } from '../services/lineLinks';

export const lineRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  // Codes are not `idempotent`: a replay store would keep the code in plain text (as with invites). A double
  // press only makes a second code, which expires on its own.
  app.post('/me/line/link-code', { schema: { response: { 201: LinkCodeResponseSchema } } }, async (req, reply) => {
    const user = await requireUser(deps, req);
    const body = await deps.database.db.transaction((tx) => issueLinkCode(deps, tx, user.id, { purpose: 'private', patientId: null }));
    return reply.status(201).send(body);
  });

  app.post('/patients/:id/line/link-code', {
    schema: { params: PatientParamsSchema, body: LinkCodeBodySchema, response: { 201: LinkCodeResponseSchema } },
  }, async (req, reply) => {
    const user = await requireUser(deps, req);
    const body = await deps.database.db.transaction(async (tx) => {
      const access = await requireAccess(tx, user.id, req.params.id, 'edit_settings');
      const purpose = req.body.purpose === 'group' ? 'group' : 'private';
      return issueLinkCode(deps, tx, user.id, { purpose, patientId: access.patient.id });
    });
    return reply.status(201).send(body);
  });

  app.get('/patients/:id/line', { schema: { params: PatientParamsSchema, response: { 200: LineStatusSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    const access = await requireAccess(deps.database.db, user.id, req.params.id, 'view');
    return lineStatus(deps, deps.database.db, user.id, access.patient.id);
  });

  app.delete('/patients/:id/line/group', { schema: { params: PatientParamsSchema, response: { 200: OkSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return idempotent(deps, req, user.id, 200, async (tx) => {
      const access = await requireAccess(tx, user.id, req.params.id, 'edit_settings');
      await unlinkGroup(deps, tx, user.id, access.patient.id);
      return { ok: true as const };
    });
  });
};
