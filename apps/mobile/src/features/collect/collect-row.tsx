import { fmtDay, fmtEgp, type CollectionItem } from '@nova/shared';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { ltr } from '@/ui/bits';
import { Text } from '@/ui/text';
import { isolate } from '@/features/leads/lead-text';
import { lateText, unitLine } from './collect-text';
import { PlanBadge } from './plan-badge';

/** One deal in To collect: the client, what is due, how late it is, and the reminder already set. */
export const CollectRow = memo(function CollectRow({
  d,
  onOpen,
}: {
  d: CollectionItem;
  onOpen: (dealId: string) => void;
}) {
  const c = useColors();
  const i = useI18n();
  const late = d.next ? lateText(i, d.next.daysLate) : null;
  return (
    <Pressable
      onPress={() => onOpen(d.dealId)}
      android_ripple={{ color: c.sunken }}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: pressed ? c.sunken : c.surface, borderBottomColor: c.line },
      ]}
      accessibilityRole="button"
    >
      <Text variant="bodyStrong">{d.clientName}</Text>
      <Text variant="small" tone="muted">
        {unitLine(d)}
      </Text>
      {d.next ? (
        <View style={s.money}>
          <Text variant="bodyStrong" tabular>
            {`${ltr(fmtEgp(d.next.amount))} ${i.t('common.egp')}`}
          </Text>
          <Text variant={late ? 'smallStrong' : 'small'} tone={late ? 'urgent' : 'muted'}>
            {[i.t('collect.due', { day: fmtDay(d.next.dueDate, i.locale) }), late]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
      ) : null}
      {d.remind ? (
        <Text variant="small">
          {i.t('collect.remindOn', { at: i.dt(d.remind.at), reason: isolate(d.remind.reason) })}
        </Text>
      ) : null}
      {d.planStatus !== 'CHECKED' ? <PlanBadge status={d.planStatus} /> : null}
    </Pressable>
  );
});

const s = StyleSheet.create({
  row: {
    gap: 4,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  money: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: space.md },
});
