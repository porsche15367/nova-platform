import type { LeadSummary } from '@nova/shared';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { ResponseClock, StatusBadge } from '@/ui/bits';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';
import { budget, plain, want } from './lead-text';

interface Props {
  lead: LeadSummary;
  onOpen: (id: string) => void;
  /** Managers see who holds each lead. */
  showHolder?: boolean;
}

/** One lead in a list: who, what they want, where it came from, and the clock or the outcome. At least 64 tall. */
export const LeadRow = memo(function LeadRow({ lead, onOpen, showHolder }: Props) {
  const c = useColors();
  const i = useI18n();
  const b = budget(i, lead);
  // Any lead on the clock shows it, like the web: a moved lead keeps its status (Interested, Call back)
  // and gets a fresh clock. Its status shows under the clock, unless it's still New.
  const onClock = !!lead.clockDeadline;
  const when =
    lead.callbackAt && lead.status === 'CALL_BACK'
      ? i.t('leads.callbackAt', { at: i.dt(lead.callbackAt) })
      : i.ago(lead.assignedAt ?? lead.createdAt);
  const meta = [i.t(`sources.${lead.source}`), when, showHolder && lead.holder ? lead.holder.name : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      onPress={() => onOpen(lead.id)}
      android_ripple={{ color: c.sunken }}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: pressed ? c.sunken : c.surface, borderBottomColor: c.line },
      ]}
      accessibilityRole="button"
      accessibilityLabel={plain(`${lead.client.name}. ${want(i, lead)}. ${meta}`)}
    >
      <View style={s.main}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {lead.client.name}
        </Text>
        <Text variant="small" numberOfLines={1}>
          {b ? `${want(i, lead)}${i.sep}${b}` : want(i, lead)}
        </Text>
        <Text variant="small" tone="muted" numberOfLines={1}>
          {meta}
        </Text>
      </View>
      <View style={s.side}>
        {onClock ? (
          <>
            <ResponseClock deadline={lead.clockDeadline} assignedAt={lead.assignedAt} />
            {lead.status !== 'NEW' ? <StatusBadge status={lead.status} /> : null}
          </>
        ) : (
          <StatusBadge status={lead.status} />
        )}
        {lead.kind === 'COLD' ? (
          <Text variant="small" tone="muted">
            {i.t('leads.typeCOLD')}
          </Text>
        ) : null}
      </View>
      <Icon name="chevron" rotate={-90} size={18} color={c.lineStrong} />
    </Pressable>
  );
});

const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 72,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  main: { flex: 1, gap: 2 },
  side: { alignItems: 'flex-end', gap: 4 },
});
