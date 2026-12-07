/** /api/v1/patients and the round endpoints of this slice (BRD 9.2, FR-D1, FR-D2). */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ConfirmBodySchema, CreatePatientBodySchema, PatientListSchema, PatientParamsSchema, PatientSchema,
  RoundActionResponseSchema, RoundDetailResponseSchema, RoundParamsSchema, SkipBodySchema, SnoozeBodySchema,
  TodayResponseSchema, UrgentAckBodySchema, OkSchema, UpdatePatientBodySchema, DeletePatientBodySchema,
} from '@yajai/contract';
import type { Deps } from '../deps';
import { requireAccess } from '../http/access';
import { idempotent } from '../http/idempotency';
import { requireUser } from '../http/session';
import { CommandQueue } from '../services/deviceCommands';
import { createPatient, deletePatient, editPatient, listPatients, patientView } from '../services/patients';
import { confirmRound, skipRound, snoozeRound } from '../services/roundActions';
import { roundDetail, today } from '../services/rounds';
import { ackUrgent } from '../services/urgent';

export const patientRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  app.get('/patients', { schema: { response: { 200: PatientListSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return { items: await listPatients(deps, user.id) };
  });

  app.post('/patients', { schema: { body: CreatePatientBodySchema, response: { 201: PatientSchema } } }, async (req, reply) => {
    const user = await requireUser(deps, req);
    return reply.status(201).send(await createPatient(deps, user.id, req.body));
  });

  app.get('/patients/:id', { schema: { params: PatientParamsSchema, response: { 200: PatientSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return patientView(deps, await requireAccess(deps.database.db, user.id, req.params.id, 'view'));
  });

  app.patch('/patients/:id', { schema: { params: PatientParamsSchema, body: UpdatePatientBodySchema, response: { 200: PatientSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return idempotent(deps, req, user.id, 200, async (tx) =>
      editPatient(deps, tx, user.id, await requireAccess(tx, user.id, req.params.id, 'edit_settings'), req.body));
  });

  app.delete('/patients/:id', { schema: { params: PatientParamsSchema, body: DeletePatientBodySchema, response: { 200: OkSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    const q = new CommandQueue(deps);
    const result = await idempotent(deps, req, user.id, 200, async (tx) => {
      await deletePatient(deps, tx, q, user.id, await requireAccess(tx, user.id, req.params.id, 'delete_patient'), req.body.confirmName);
      return { ok: true as const };
    });
    q.wakeAll();
    return result;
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
      patient: await patientView(deps, access),
      round: await roundDetail(deps, access, req.params.date, req.params.round),
    };
  });

  const roundAction = { params: RoundParamsSchema, response: { 200: RoundActionResponseSchema } };

  app.post('/patients/:id/rounds/:date/:round/confirm', { schema: { ...roundAction, body: ConfirmBodySchema } }, async (req) => {
    const user = await requireUser(deps, req);
    const { id, date, round } = req.params;
    return idempotent(deps, req, user.id, 200, async (tx) => {
      const access = await requireAccess(tx, user.id, id, 'confirm');
      return { round: await confirmRound(deps, tx, { access, actor: { type: 'user', id: user.id }, date, round }) };
    });
  });

  app.post('/patients/:id/rounds/:date/:round/skip', { schema: { ...roundAction, body: SkipBodySchema } }, async (req) => {
    const user = await requireUser(deps, req);
    const { id, date, round } = req.params;
    return idempotent(deps, req, user.id, 200, async (tx) => {
      const access = await requireAccess(tx, user.id, id, 'skip');
      return { round: await skipRound(deps, tx, { access, actor: { type: 'user', id: user.id }, date, round }, req.body.reason) };
    });
  });

  app.post('/patients/:id/rounds/:date/:round/snooze', { schema: { ...roundAction, body: SnoozeBodySchema } }, async (req) => {
    const user = await requireUser(deps, req);
    const { id, date, round } = req.params;
    return idempotent(deps, req, user.id, 200, async (tx) => {
      const access = await requireAccess(tx, user.id, id, ['snooze_caregiver', 'snooze_patient']);
      return { round: await snoozeRound(deps, tx, { access, actor: { type: 'user', id: user.id }, date, round }) };
    });
  });

  app.post('/patients/:id/urgent/ack', {
    schema: { params: PatientParamsSchema, body: UrgentAckBodySchema, response: { 200: OkSchema } },
  }, async (req) => {
    const user = await requireUser(deps, req);
    return idempotent(deps, req, user.id, 200, async (tx) => {
      const access = await requireAccess(tx, user.id, req.params.id, 'ack_urgent');
      await ackUrgent(deps, tx, access, user.id, req.body.lastMissedRound);
      return { ok: true as const };
    });
  });
};
