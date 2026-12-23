import { DashboardView } from '@/features/insights/dashboard-view';
import { topScope } from '@/features/insights/scope';
import { GroupView } from '@/features/insights/group-view';
import { rolesOf, useMe } from '@/lib/me';
import { StateView } from '@/ui/bits';

export default function Insights() {
  const me = useMe();
  const scope = topScope(rolesOf(me.data));
  if (!me.data || !scope)
    return <StateView loading={me.isLoading} error={null} onRetry={() => void me.refetch()} />;
  return scope === 'GROUP' ? <GroupView /> : <DashboardView scope={scope} />;
}
