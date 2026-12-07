/** GET/PATCH /patients/:id/settings (FR-SET-2, FR-SET-3, BRD 9.2). */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { PatientParamsSchema, SettingsPatchSchema, SettingsSchema } from '@yajai/contract';
import type { Deps } from '../deps';
import { requireAccess } from '../http/access';
import { idempotent } from '../http/idempotency';
import { requireUser } from '../http/session';
import { patchSettings, readSettings } from '../services/settings';

export const settingsRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  app.get('/patients/:id/settings', { schema: { params: PatientParamsSchema, response: { 200: SettingsSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return readSettings(deps.database.db, await requireAccess(deps.database.db, user.id, req.params.id, 'view'));
  });

  app.patch('/patients/:id/settings', {
    schema: { params: PatientParamsSchema, body: SettingsPatchSchema, response: { 200: SettingsSchema } },
  }, async (req) => {
    const user = await requireUser(deps, req);
    return idempotent(deps, req, user.id, 200, (tx) => patchSettings(deps, tx, user.id, req.params.id, req.body));
  });
};
