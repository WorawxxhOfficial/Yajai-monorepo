/** `/device/v1`: what the ESP32 firmware (and `scripts/device-sim.ts`) calls (BRD 10, docs/DEVICE-PROTOCOL.md). */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  DeviceCommandAckBodySchema, DeviceCommandParamsSchema, DeviceCommandsQuerySchema, DeviceCommandsResponseSchema,
  DeviceConfigSchema, DeviceEventsBodySchema, DeviceEventsResponseSchema, DeviceStatusBodySchema, DeviceStatusResponseSchema,
  OkSchema,
} from '@yajai/contract';
import type { Deps } from '../deps';
import { DeviceRateLimit, requireDevice } from '../http/deviceAuth';
import { acknowledge, deviceConfig, pollCommands, recordEvents, recordStatus } from '../services/deviceProtocol';

export const deviceRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  const limit = new DeviceRateLimit();

  app.get('/config', { schema: { response: { 200: DeviceConfigSchema } } }, async (req) =>
    deviceConfig(deps, await requireDevice(deps, limit, req)));

  app.post('/status', { schema: { body: DeviceStatusBodySchema, response: { 200: DeviceStatusResponseSchema } } }, async (req) =>
    recordStatus(deps, await requireDevice(deps, limit, req), req.body));

  app.post('/events', { schema: { body: DeviceEventsBodySchema, response: { 200: DeviceEventsResponseSchema } } }, async (req) =>
    recordEvents(deps, await requireDevice(deps, limit, req), req.body.events));

  app.get('/commands', { schema: { querystring: DeviceCommandsQuerySchema, response: { 200: DeviceCommandsResponseSchema } } }, async (req, reply) => {
    const device = await requireDevice(deps, limit, req);
    // stop waiting when the device hangs up (the response closes before we answer)
    const hangUp = new AbortController();
    reply.raw.once('close', () => hangUp.abort());
    return { commands: await pollCommands(deps, device.id, req.query.wait, hangUp.signal) };
  });

  app.post('/commands/:id/ack', { schema: { params: DeviceCommandParamsSchema, body: DeviceCommandAckBodySchema, response: { 200: OkSchema } } }, async (req) => {
    await acknowledge(deps, await requireDevice(deps, limit, req), req.params.id, req.body);
    return { ok: true as const };
  });
};
