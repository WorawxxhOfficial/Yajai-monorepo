/** Medications (FR-MED-1…4, BRD 9.2): list and add under a patient; edit and delete by id. */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  MedicationBodySchema, MedicationListSchema, MedicationParamsSchema, MedicationPatchSchema, MedicationSaveResponseSchema,
  OkSchema, PatientParamsSchema,
} from '@yajai/contract';
import { required } from '@yajai/domain';
import type { Db } from '../db/client';
import { activeMedications, findActiveMedication } from '../db/repositories/medications';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { requireAccess } from '../http/access';
import { idempotent } from '../http/idempotency';
import { requireUser } from '../http/session';
import { changeMedication, medicationDto } from '../services/medications';

/** The medication and the caller's right to edit it; someone outside the patient's team gets 404. */
async function editableMedication(tx: Db, userId: string, id: string) {
  const med = await findActiveMedication(tx, id);
  if (!med) throw new AppError('NOT_FOUND');
  await requireAccess(tx, userId, med.patientId, 'edit_meds');
  return med;
}

export const medicationRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  app.get('/patients/:id/medications', { schema: { params: PatientParamsSchema, response: { 200: MedicationListSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    await requireAccess(deps.database.db, user.id, req.params.id, 'view');
    return { items: (await activeMedications(deps.database.db, req.params.id)).map(medicationDto) };
  });

  app.post('/patients/:id/medications', {
    schema: { params: PatientParamsSchema, body: MedicationBodySchema, response: { 201: MedicationSaveResponseSchema } },
  }, async (req, reply) => {
    const user = await requireUser(deps, req);
    const body = await idempotent(deps, req, user.id, 201, async (tx) => {
      await requireAccess(tx, user.id, req.params.id, 'edit_meds');
      return required(await changeMedication(deps, tx, { patientId: req.params.id, userId: user.id, replaces: null, body: req.body }), 'saved medication');
    });
    return reply.status(201).send(body);
  });

  app.patch('/medications/:id', {
    schema: { params: MedicationParamsSchema, body: MedicationPatchSchema, response: { 200: MedicationSaveResponseSchema } },
  }, async (req) => {
    const user = await requireUser(deps, req);
    return idempotent(deps, req, user.id, 200, async (tx) => {
      const med = await editableMedication(tx, user.id, req.params.id);
      const body = { ...medicationDto(med), ...req.body };
      return required(await changeMedication(deps, tx, { patientId: med.patientId, userId: user.id, replaces: med, body }), 'saved medication');
    });
  });

  app.delete('/medications/:id', { schema: { params: MedicationParamsSchema, response: { 200: OkSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return idempotent(deps, req, user.id, 200, async (tx) => {
      const med = await editableMedication(tx, user.id, req.params.id);
      await changeMedication(deps, tx, { patientId: med.patientId, userId: user.id, replaces: med, body: null });
      return { ok: true as const };
    });
  });
};
