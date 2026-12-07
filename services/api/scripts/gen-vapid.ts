/**
 * Web Push keys for `deploy/.env` (BRD 12.1). Prints the three VAPID lines; keep the private key secret.
 *
 *   pnpm gen-vapid mailto:you@example.com
 */
import webpush from 'web-push';
import { z } from 'zod';

const subject = z.string().regex(/^(mailto:|https:)/, 'give a mailto: or https: contact, e.g. mailto:you@example.com').parse(process.argv[2]);
const keys = webpush.generateVAPIDKeys();
process.stdout.write(`VAPID_PUBLIC_KEY=${keys.publicKey}\nVAPID_PRIVATE_KEY=${keys.privateKey}\nVAPID_SUBJECT=${subject}\n`);
