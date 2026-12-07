import { describe, expect, it } from 'vitest';
import { keyBytes } from './push';

describe('keyBytes', () => {
  it('decodes base64url without padding, as VAPID keys come', () => {
    expect([...keyBytes('AQID')]).toEqual([1, 2, 3]);
    expect([...keyBytes('-_8')]).toEqual([251, 255]);
    expect(keyBytes('BPo1Z-A4e8yCaCu_UnbT4Ow_QbYO6a4n3mkCzduKkd7jPAVjboZpK5J9Cx2soghb6-6XPa73SM6x-cIicjZcoPs')).toHaveLength(65);
  });
});
