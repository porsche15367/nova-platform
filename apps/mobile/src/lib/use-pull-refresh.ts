import { useCallback, useState } from 'react';

/**
 * Props for a RefreshControl that spins only for a pull the person made. Tying `refreshing` to a query's
 * isRefetching also spins it for background refetches (coming back to a screen, a live update), which
 * leaves the spinner on and pushes the list down.
 */
export function usePullRefresh(refresh: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    refresh().finally(() => setRefreshing(false));
  }, [refresh]);
  return { refreshing, onRefresh };
}
