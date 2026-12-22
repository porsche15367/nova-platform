import { useMemo } from 'react';
import { headerFont } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';

/** Native stack headers in the brand colours, the same in every tab. */
export function useStackOptions() {
  const c = useColors();
  return useMemo(
    () => ({
      headerTitleStyle: { ...headerFont(600), color: c.ink },
      headerLargeTitleStyle: { ...headerFont(700), color: c.ink },
      headerTintColor: c.action,
      headerStyle: { backgroundColor: c.surface },
      headerLargeStyle: { backgroundColor: c.ground },
      headerShadowVisible: false,
      contentStyle: { backgroundColor: c.ground },
      headerBackButtonDisplayMode: 'minimal' as const,
    }),
    [c],
  );
}
