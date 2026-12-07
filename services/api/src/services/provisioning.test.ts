import { describe, expect, it } from 'vitest';
import { ClaimCodeSchema, DeviceAuthSchema, DeviceIdSchema } from '@yajai/contract';
import { newCredentials, pairingUrl, secretsHeader } from './provisioning';

describe('device provisioning (FR-OPS-1)', () => {
  it('makes ids, claim codes and secrets the protocol accepts, without look-alike characters', () => {
    for (let i = 0; i < 200; i++) {
      const c = newCredentials();
      expect(DeviceIdSchema.safeParse(c.deviceId).success).toBe(true);
      expect(ClaimCodeSchema.safeParse(c.claimCode).success).toBe(true);
      expect(DeviceAuthSchema.safeParse(`Device ${c.deviceId}:${c.secret}`).success).toBe(true);
      expect(c.deviceId.slice(3) + c.claimCode).not.toMatch(/[IO01]/);
    }
  });

  it('puts the id and code in the pairing link and the secret only in secrets.h', () => {
    const c = { deviceId: 'YJ-7Q3K', claimCode: 'ABC234', secret: 's'.repeat(43) };
    expect(pairingUrl('https://yajai.example/', c)).toBe('https://yajai.example/#/pair?d=YJ-7Q3K&c=ABC234');
    const h = secretsHeader(c, 'https://api.yajai.example/');
    expect(h).toContain('#define YAJAI_DEVICE_ID "YJ-7Q3K"');
    expect(h).toContain(`#define YAJAI_DEVICE_SECRET "${c.secret}"`);
    expect(h).toContain('#define YAJAI_API_BASE "https://api.yajai.example"');
  });
});
