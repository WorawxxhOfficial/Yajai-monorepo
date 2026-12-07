/** Web Push subscriptions (FR-PUSH, BRD 9.2). */
import { z } from 'zod';

export const PushSubscriptionBodySchema = z.object({
  endpoint: z.url().max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
}).strict();
export type PushSubscriptionBody = z.infer<typeof PushSubscriptionBodySchema>;

export const PushUnsubscribeBodySchema = z.object({ endpoint: z.url().max(1000) }).strict();

export const VapidKeyResponseSchema = z.object({ publicKey: z.string() });

/** Payload the service worker receives; a click opens `url` (FR-PUSH-4). */
export const PushPayloadSchema = z.object({ title: z.string(), body: z.string(), url: z.string(), tag: z.string() });
export type PushPayload = z.infer<typeof PushPayloadSchema>;
