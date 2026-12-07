/**
 * @yajai/contract — the shapes every part of YaJai agrees on: the web app, the API server,
 * the LINE bot and (as documentation) the ESP32 firmware. Every outside input is parsed with
 * these zod schemas on both sides (AGENTS.md "One way to do each job").
 * Source: docs/BRD.md sections 3, 4, 8, 9 and 10.
 */
export * from './primitives';
export * from './escalation';
export * from './errors';
export * from './permissions';
export * from './device';
export * from './api/common';
export * from './api/auth';
export * from './api/patients';
export * from './api/rounds';
export * from './api/medications';
export * from './api/history';
export * from './api/settings';
export * from './api/line';
export * from './api/lineWebhook';
export * from './api/devices';
export * from './api/push';
export * from './api/admin';
