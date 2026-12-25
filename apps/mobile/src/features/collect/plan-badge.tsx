import type { PlanStatus } from '@nova/shared';
import { useI18n } from '@/lib/i18n';
import { useColors } from '@/lib/use-theme';
import { Badge } from '@/ui/bits';

/** Where the deal's payment plan stands, same colours as the web. */
export function PlanBadge({ status }: { status: PlanStatus }) {
  const c = useColors();
  const { t } = useI18n();
  const look = {
    MISSING: [c.clockSoft, c.clockInk],
    READY: [c.actionSoft, c.action],
    CHECKED: [c.positiveSoft, c.positive],
    RETURNED: [c.urgentSoft, c.urgent],
  }[status];
  return <Badge label={`${t('plans.pick')}: ${t(`plans.status.${status}`)}`} bg={look[0]!} fg={look[1]!} />;
}
