/** Pairing, device commands, the tray and refill mode from the app (FR-PAIR, FR-MED-2, FR-REF, BRD 9.2). */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  AppDeviceCommandBodySchema, DeviceClaimBodySchema, OkSchema, PairingParamsSchema, PairingSchema, PatientParamsSchema,
  RefillResponseSchema, RefillStepSchema, RoundActionResponseSchema, RoundParamsSchema, SlotsResponseSchema, TakeBodySchema,
} from '@yajai/contract';
import type { Db } from '../db/client';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { requireAccess } from '../http/access';
import { idempotent } from '../http/idempotency';
import { requireUser } from '../http/session';
import { CommandQueue } from '../services/deviceCommands';
import { appDeviceCommand, claimDevice, pairingStatus, unpairDevice } from '../services/pairing';
import { refillState, refillStep, slots } from '../services/refill';
import { requestTake } from '../services/roundActions';

const RefillStepParamsSchema = PatientParamsSchema.extend({ step: RefillStepSchema });

export const deviceAppRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  /** Run `work` in a transaction with a command queue; wake the devices once it has committed. */
  const withCommands = async <T>(work: (tx: Db, q: CommandQueue) => Promise<T>, run = (f: (tx: Db) => Promise<T>) => deps.database.db.transaction(f)) => {
    const q = new CommandQueue(deps);
    const result = await run((tx) => work(tx, q));
    q.wakeAll();
    return result;
  };

  // Not `idempotent`: a wrong code must stay counted, so the refusal is thrown after the commit.
  app.post('/devices/claim', { schema: { body: DeviceClaimBodySchema, response: { 201: PairingSchema } } }, async (req, reply) => {
    const user = await requireUser(deps, req);
    const result = await withCommands((tx, q) => claimDevice(deps, tx, q, user.id, req.body));
    if (!result.ok) throw new AppError(result.code);
    return reply.status(201).send(result.pairing);
  });

  app.get('/pairing/:id', { schema: { params: PairingParamsSchema, response: { 200: PairingSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return pairingStatus(deps, user.id, req.params.id);
  });

  app.delete('/patients/:id/device', { schema: { params: PatientParamsSchema, response: { 200: OkSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return withCommands(async (tx, q) => {
      await unpairDevice(deps, tx, q, user.id, req.params.id);
      return { ok: true as const };
    }, (f) => idempotent(deps, req, user.id, 200, f));
  });

  app.post('/patients/:id/device/commands', {
    schema: { params: PatientParamsSchema, body: AppDeviceCommandBodySchema, response: { 200: OkSchema } },
  }, async (req) => {
    const user = await requireUser(deps, req);
    return withCommands(async (tx, q) => {
      await appDeviceCommand(deps, tx, q, user.id, req.params.id, req.body.type);
      return { ok: true as const };
    }, (f) => idempotent(deps, req, user.id, 200, f));
  });

  app.post('/patients/:id/rounds/:date/:round/take', {
    schema: { params: RoundParamsSchema, body: TakeBodySchema, response: { 200: RoundActionResponseSchema } },
  }, async (req) => {
    const user = await requireUser(deps, req);
    const { id, date, round } = req.params;
    return withCommands(async (tx, q) => {
      const access = await requireAccess(tx, user.id, id, 'take');
      return { round: await requestTake(deps, tx, q, { access, actor: { type: 'user', id: user.id }, date, round }) };
    }, (f) => idempotent(deps, req, user.id, 200, f));
  });

  app.get('/patients/:id/slots', { schema: { params: PatientParamsSchema, response: { 200: SlotsResponseSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return slots(deps, await requireAccess(deps.database.db, user.id, req.params.id, 'view'));
  });

  app.get('/patients/:id/refill', { schema: { params: PatientParamsSchema, response: { 200: RefillResponseSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return refillState(deps, await requireAccess(deps.database.db, user.id, req.params.id, 'refill'));
  });

  app.post('/patients/:id/refill/:step', { schema: { params: RefillStepParamsSchema, response: { 200: RefillResponseSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return withCommands(async (tx, q) => {
      const access = await requireAccess(tx, user.id, req.params.id, 'refill');
      return refillStep({ deps, tx, q, access, userId: user.id }, req.params.step);
    }, (f) => idempotent(deps, req, user.id, 200, f));
  });
};
