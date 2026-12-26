import { ApiError } from '@nova/api-client';
import { hrErrorText, type HrTone } from '@nova/shared';
import * as Haptics from 'expo-haptics';
import { useCallback, useState } from 'react';
import { Linking } from 'react-native';
import { errorText } from '@/lib/api';
import { useI18n, type I18n } from '@/lib/i18n';
import { refreshHr } from '@/lib/query';
import type { Colors } from '@/lib/theme';
import { useToast } from '@/ui/toast';
import { NoLocation } from './where';

/** A refusal in the reader's language when we know it. */
export function hrMessage(i: I18n, e: unknown): string {
  if (e instanceof NoLocation)
    return i.t({ denied: 'mobile.locDenied', fake: 'mobile.locFake', off: 'hr.err.locOff' }[e.why]);
  return (e instanceof ApiError && hrErrorText(i, e.body)) || errorText(e, i.t('common.error'));
}

/** One save at a time: a word when it worked, the refusal when it did not, and My work reads again either way. */
export function useHrSave() {
  const i = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (work: () => Promise<unknown>, done?: string): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        await work();
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (done) useToast.getState().show(i.t(done));
        return true;
      } catch (e) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setError(hrMessage(i, e));
        return false;
      } finally {
        setBusy(false);
        refreshHr();
      }
    },
    [i],
  );
  return { busy, error, setError, run };
}

/** Opens a paper in the phone's own viewer. */
export async function openFile(i: I18n, link: () => Promise<{ url: string }>) {
  try {
    await Linking.openURL((await link()).url);
  } catch (e) {
    useToast.getState().show(hrMessage(i, e), 'error');
  }
}

export function toneLook(c: Colors, tone: HrTone): { bg: string; fg: string } {
  return {
    good: { bg: c.positiveSoft, fg: c.positive },
    wait: { bg: c.clockSoft, fg: c.clockInk },
    bad: { bg: c.urgentSoft, fg: c.urgent },
    plain: { bg: c.sunken, fg: c.inkMuted },
  }[tone];
}
