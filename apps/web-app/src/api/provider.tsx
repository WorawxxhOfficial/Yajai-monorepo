/** Provides the one `ApiClient` and the TanStack Query client to the app. */
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, type ReactNode } from 'react';
import type { ApiClient } from './client';
import { ApiError } from './client';
import { HttpApiClient } from './http';
import { keys } from './keys';

const ApiContext = createContext<ApiClient | null>(null);

export function useApi(): ApiClient {
  const api = useContext(ApiContext);
  if (!api) throw new Error('useApi outside ApiProvider');
  return api;
}

/** Retry network blips, never a 4xx answer (it will not change on its own). */
const shouldRetry = (failures: number, err: unknown) =>
  failures < 2 && !(err instanceof ApiError && err.status >= 400 && err.status < 500);

export function makeQueryClient(): QueryClient {
  const qc: QueryClient = new QueryClient({
    // a session that ended (logout elsewhere, expiry) shows the sign-in screen instead of a broken page
    queryCache: new QueryCache({
      onError: (err, query) => {
        if (err instanceof ApiError && err.code === 'UNAUTHENTICATED' && query.queryKey[0] !== keys.me[0]) {
          void qc.invalidateQueries({ queryKey: keys.me });
        }
      },
    }),
    defaultOptions: { queries: { retry: shouldRetry, refetchOnWindowFocus: true, staleTime: 5_000 } },
  });
  return qc;
}

export function ApiProvider({ api, queryClient, children }: { api: ApiClient; queryClient: QueryClient; children: ReactNode }) {
  return (
    <ApiContext.Provider value={api}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ApiContext.Provider>
  );
}

/**
 * Picks the client for this build. In normal builds `VITE_DEMO` is not "1", Vite replaces the condition
 * with `false`, and the demo module is never bundled (FR-DEMO-2, checked by scripts/check-bundle.mjs).
 */
export async function createApiClient(): Promise<ApiClient> {
  if (import.meta.env.VITE_DEMO === '1') {
    const { DemoApiClient } = await import('../demo/client');
    return new DemoApiClient();
  }
  return new HttpApiClient();
}
