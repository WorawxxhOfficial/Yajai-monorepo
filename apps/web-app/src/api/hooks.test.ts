import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { Me } from '@yajai/contract';
import { ApiError } from './client';
import { switchUser } from './hooks';
import { keys } from './keys';

const ME: Me = { id: '0b8a5a52-31d4-4c4a-9e29-3f0d2c1f5a11', email: 'a@b.co', displayName: 'เอ', lineLinked: false, isOperator: false };

describe('switchUser', () => {
  // regression: qc.clear() after sign-in orphaned the shell's `me` observer, so the sign-in screen never went away
  it('updates the mounted `me` observer after sign-in and drops the old user data', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const observer = new QueryObserver(qc, {
      queryKey: keys.me, queryFn: () => Promise.reject(new ApiError('UNAUTHENTICATED', 'x', 401)),
    });
    const seen: (Me | undefined)[] = [];
    const stop = observer.subscribe((r) => seen.push(r.data));
    await qc.fetchQuery({ queryKey: keys.me, queryFn: () => Promise.reject(new ApiError('UNAUTHENTICATED', 'x', 401)) }).catch(() => undefined);
    qc.setQueryData(keys.patients, [{ id: 'old' }]);

    switchUser(qc, ME);

    expect(seen.at(-1)).toEqual(ME);
    expect(observer.getCurrentResult().isError).toBe(false);
    expect(qc.getQueryData(keys.patients)).toBeUndefined();
    stop();
  });

  it('after sign-out refetches `me` so the shell falls back to the sign-in screen', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let signedIn = true;
    const observer = new QueryObserver(qc, {
      queryKey: keys.me,
      queryFn: () => (signedIn ? Promise.resolve(ME) : Promise.reject(new ApiError('UNAUTHENTICATED', 'x', 401))),
    });
    const stop = observer.subscribe(() => undefined);
    await observer.refetch();
    qc.setQueryData(keys.today('p1'), { any: 1 });
    signedIn = false;

    switchUser(qc, null);
    await qc.getQueryCache().find({ queryKey: keys.me })?.promise?.catch(() => undefined);

    expect(observer.getCurrentResult().error).toBeInstanceOf(ApiError);
    expect(qc.getQueryData(keys.today('p1'))).toBeUndefined();
    stop();
  });
});
