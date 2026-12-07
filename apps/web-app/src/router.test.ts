import { describe, expect, it } from 'vitest';
import { parse } from './router';

describe('parse', () => {
  it('reads a valid round route', () => {
    expect(parse('#/round/malee/2026-12-06/noon')).toEqual({ name: 'round', patientId: 'malee', date: '2026-12-06', round: 'noon' });
  });
  it('falls back to overview for a malformed date or round', () => {
    expect(parse('#/round/malee/garbage/noon')).toEqual({ name: 'overview' });
    expect(parse('#/round/malee/2026-13-01/noon')).toEqual({ name: 'overview' });
    expect(parse('#/round/malee/2026-12-06/lunch')).toEqual({ name: 'overview' });
  });
  it('reads med routes', () => {
    expect(parse('#/meds/new')).toEqual({ name: 'med-edit' });
    expect(parse('#/meds/edit/m1')).toEqual({ name: 'med-edit', id: 'm1' });
    expect(parse('#/refill')).toEqual({ name: 'refill' });
    expect(parse('#/refill/malee')).toEqual({ name: 'refill', patientId: 'malee' });
    expect(parse('#/unknown')).toEqual({ name: 'overview' });
  });
});
