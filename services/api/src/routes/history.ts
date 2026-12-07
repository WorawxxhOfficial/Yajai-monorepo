/** History, CSV export and activity feed (FR-HIS-1…4, BRD 9.2). */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ActivityPageSchema, HistoryQuerySchema, HistoryResponseSchema, PageQuerySchema, PatientParamsSchema,
} from '@yajai/contract';
import type { Deps } from '../deps';
import { requireAccess } from '../http/access';
import { requireUser } from '../http/session';
import { activityPage, historyCsv, historyGrid } from '../services/history';

export const historyRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  const db = deps.database.db;

  app.get('/patients/:id/history', {
    schema: { params: PatientParamsSchema, querystring: HistoryQuerySchema, response: { 200: HistoryResponseSchema } },
  }, async (req) => {
    const user = await requireUser(deps, req);
    const access = await requireAccess(db, user.id, req.params.id, 'view');
    return historyGrid(deps, db, access, req.query.from, req.query.to);
  });

  app.get('/patients/:id/history.csv', { schema: { params: PatientParamsSchema, querystring: HistoryQuerySchema } }, async (req, reply) => {
    const user = await requireUser(deps, req);
    const access = await requireAccess(db, user.id, req.params.id, 'view');
    const csv = await historyCsv(deps, db, access, req.query.from, req.query.to);
    return reply
      .type('text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="yajai-${req.query.from}-${req.query.to}.csv"`)
      .send(csv);
  });

  app.get('/patients/:id/activity', {
    schema: { params: PatientParamsSchema, querystring: PageQuerySchema, response: { 200: ActivityPageSchema } },
  }, async (req) => {
    const user = await requireUser(deps, req);
    const access = await requireAccess(db, user.id, req.params.id, 'view');
    return activityPage(db, access, req.query.cursor, req.query.limit);
  });
};
