'use client';
import { ApiError, createApiClient } from '@nova/api-client';
import useSWR, { type SWRConfiguration } from 'swr';

export const api = createApiClient({ baseUrl: '/api' });
export { ApiError };

/** useApi(['leads', view], () => api.leads.list({ view })) */
export function useApi<T>(key: unknown[] | null, fetcher: () => Promise<T>, config?: SWRConfiguration<T>) {
  return useSWR<T>(key, fetcher, { revalidateOnFocus: true, ...config });
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return e instanceof Error ? e.message : String(e);
}
