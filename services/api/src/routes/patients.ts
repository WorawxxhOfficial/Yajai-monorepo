/** /api/v1/patients and the round endpoints of this slice (BRD 9.2, FR-D1, FR-D2). */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ConfirmBodySchema, CreatePatientBodySchema, PatientListSchema, PatientParamsSchema, PatientSchema,
  RoundActionResponseSchema, RoundDetailResponseSchema, RoundParamsSchema, TodayResponseSchema,
} from '@yajai/contract';
import type { Deps } from '../deps';
import { requireAccess } from '../http/access';
import { idempotent } from '../http/idempotency';
import { requireUser } from '../http/session';
import { createPatient, listPatients } from '../services/patients';
import { confirmRound, roundDetail, today } from '../services/rounds';
import { patientDto } from '../services/views';

export const patientRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  app.get('/patients', { schema: { response: { 200: PatientListSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return { items: await listPatients(deps, user.id) };
  });

  app.post('/patients', { schema: { body: CreatePatientBodySchema, response: { 201: PatientSchema } } }, async (req, reply) => {
    const user = await requireUser(deps, req);
    return reply.status(201).send(await createPatient(deps, user.id, req.body));
  });

  app.get('/patients/:id/today', { schema: { params: PatientParamsSchema, response: { 200: TodayResponseSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    const access = await requireAccess(deps.database.db, user.id, req.params.id, 'view');
    return today(deps, access);
  });

  app.get('/patients/:id/rounds/:date/:round', {
    schema: { params: RoundParamsSchema, response: { 200: RoundDetailResponseSchema } },
  }, async (req) => {
    const user = await requireUser(deps, req);
    const access = await requireAccess(deps.database.db, user.id, req.params.id, 'view');
    return {
      patient: patientDto(access.patient, access.membership, deps.cipher),
      round: await roundDetail(deps, access, req.params.date, req.params.round),
    };
  });

  app.post('/patients/:id/rounds/:date/:round/confirm', {
    schema: { params: RoundParamsSchema, body: ConfirmBodySchema, response: { 200: RoundActionResponseSchema } },
  }, async (req) => {
    const user = await requireUser(deps, req);
    const { id, date, round } = req.params;
    return idempotent(deps, req, user.id, 200, async (tx) => {
      const access = await requireAccess(tx, user.id, id, 'confirm');
      return { round: await confirmRound(deps, tx, access, user.id, date, round) };
    });
  });
};
