import type { CollectionDetail } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { queryClient, refreshCollections } from '@/lib/query';
import { useToast } from '@/ui/toast';
import { refusal } from './collect-text';

/** How many deals are in each view: the chips' counts and the tab badge. */
export function useCollectSummary(enabled = true) {
  return useQuery({
    queryKey: ['collect', 'summary'],
    queryFn: () => api.collections.summary(),
    enabled,
    refetchInterval: 60_000,
  });
}

export const dealKey = (dealId: string) => ['collect', 'deal', dealId];

/** Saves one change to a deal's collection, shows the new state at once and refreshes the lists. */
export function useCollectSave(dealId: string, onSaved: () => void) {
  const i = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(work: () => Promise<CollectionDetail>, done: string) {
    setBusy(true);
    setError(null);
    try {
      queryClient.setQueryData(dealKey(dealId), await work());
      refreshCollections();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      useToast.getState().show(i.t(done));
      onSaved();
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setError(refusal(i, e));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, save };
}
