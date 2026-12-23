import { DashboardView } from '@/features/insights/dashboard-view';
import { topScope } from '@/features/insights/scope';
import { GroupView } from '@/features/insights/group-view';
import { rolesOf, useMe } from '@/lib/me';
import { StateView } from '@/ui/bits';
import { errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

export default function Insights() {
  const i = useI18n();
  const me = useMe();
  const scope = topScope(rolesOf(me.data));
  if (!me.data || !scope)
    return (
      <StateView
        loading={me.isLoading}
        error={me.error ? errorText(me.error, i.t('common.error')) : null}
        onRetry={() => void me.refetch()}
      />
    );
  return scope === 'GROUP' ? <GroupView /> : <DashboardView scope={scope} />;
}
