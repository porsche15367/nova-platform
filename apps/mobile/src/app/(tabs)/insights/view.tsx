import { Stack, useLocalSearchParams } from 'expo-router';
import { DashboardView, type Scope } from '@/features/insights/dashboard-view';

/** One team or sales unit, opened from a row in Insights. */
export default function InsightsDrill() {
  const { scope, id, name } = useLocalSearchParams<{ scope: Scope; id: string; name?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: name ?? '' }} />
      <DashboardView scope={scope} id={id} />
    </>
  );
}
