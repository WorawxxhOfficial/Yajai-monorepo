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
    expect(parse('#/meds')).toEqual({ name: 'meds' });
    expect(parse('#/meds/p1')).toEqual({ name: 'meds', patientId: 'p1' });
    expect(parse('#/meds/p1/new')).toEqual({ name: 'med-edit', patientId: 'p1' });
    expect(parse('#/meds/p1/edit/m1')).toEqual({ name: 'med-edit', patientId: 'p1', id: 'm1' });
    expect(parse('#/refill')).toEqual({ name: 'refill' });
    expect(parse('#/refill/malee')).toEqual({ name: 'refill', patientId: 'malee' });
    expect(parse('#/unknown')).toEqual({ name: 'overview' });
  });
  it('reads patient tabs and invite links', () => {
    expect(parse('#/history/p1')).toEqual({ name: 'history', patientId: 'p1' });
    expect(parse('#/settings')).toEqual({ name: 'settings' });
    expect(parse('#/invite/abc')).toEqual({ name: 'invite', token: 'abc' });
    expect(parse('#/invite')).toEqual({ name: 'overview' });
  });
});
