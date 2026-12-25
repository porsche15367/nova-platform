import type { LeadSummary, PropertyItem, UnitMatch } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { PropertySheet, shareText } from '@/features/inventory/property-sheet';
import { api } from '@/lib/api';
import { useI18n, type I18n } from '@/lib/i18n';
import { space, TAP } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { ltr, Panel, SectionTitle, StateView } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Icon } from '@/ui/icon';
import { useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';
import { waLink } from './lead-text';

/** How many units show at first, and after each "Show more". */
const STEPS = [3, 10, 50];
/** Nobody is looking for a unit any more. */
const OVER: LeadSummary['status'][] = ['DONE_DEAL', 'NOT_INTERESTED'];

/** "Apartment · 3 rooms · 150 m² · Mountain View" */
export function matchLine(i: I18n, u: UnitMatch) {
  return [
    i.t(`types.${u.propertyType}`),
    u.rooms ? (u.rooms === 1 ? i.t('match.oneRoom') : i.t('match.rooms', { n: u.rooms })) : null,
    u.areaSqm ? `${i.num(u.areaSqm)} ${i.t('inv.sqm')}` : null,
    u.developerName,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Why it is on the list, where that isn't plain from the line above. */
export function matchReasons(i: I18n, u: UnitMatch): Array<{ text: string; good: boolean }> {
  const out: Array<{ text: string; good: boolean }> = [];
  if (u.sameProject) out.push({ text: i.t('match.sameProject'), good: true });
  else if (u.sameDeveloper) out.push({ text: i.t('match.sameDeveloper'), good: true });
  if (u.budget === 'OVER') out.push({ text: i.t('match.over'), good: false });
  if (u.budget === 'UNDER') out.push({ text: i.t('match.under'), good: false });
  return out;
}

/** Available units that suit what the lead's client asked for, ready to open or, for their salesman, to send. */
export function MatchingUnits({ lead, share }: { lead: LeadSummary; share: boolean }) {
  const c = useColors();
  const i = useI18n();
  const [step, setStep] = useState(0);
  const [unit, setUnit] = useState<PropertyItem | null>(null);
  const sheet = useSheet();
  const over = OVER.includes(lead.status);
  const q = useQuery({
    queryKey: ['matches', lead.id, STEPS[step]],
    queryFn: () => api.inventory.matches(lead.id, STEPS[step]),
    enabled: !over,
    placeholderData: (prev) => prev,
  });
  if (over) return null;
  const m = q.data;
  const count = m?.total ? (m.total === 1 ? i.t('match.one') : i.t('match.count', { n: m.total })) : null;
  return (
    <>
      <SectionTitle>{count ?? i.t('match.title')}</SectionTitle>
      <View style={{ paddingHorizontal: space.lg, gap: space.sm }}>
        {!m && q.error ? (
          <Panel style={s.note}>
            <Text tone="muted">{i.t('match.failed')}</Text>
            <Button kind="secondary" label={i.t('match.retry')} onPress={() => void q.refetch()} />
          </Panel>
        ) : !m ? (
          <StateView loading />
        ) : !m.items.length ? (
          <Panel style={s.note}>
            <Text tone="muted">{i.t(m.noDetails ? 'match.noDetails' : 'match.none')}</Text>
          </Panel>
        ) : (
          <Panel>
            {m.items.map((u, k) => (
              <View
                key={u.id}
                style={[s.row, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}
              >
                <Pressable
                  onPress={() => {
                    setUnit(u);
                    sheet.open();
                  }}
                  android_ripple={{ color: c.sunken }}
                  accessibilityRole="button"
                  accessibilityLabel={i.t('inv.detailsOf', { code: u.code })}
                  style={({ pressed }) => [s.unit, pressed && { backgroundColor: c.sunken }]}
                >
                  <View style={s.head}>
                    <Text variant="bodyStrong" style={{ flexShrink: 1 }}>
                      {`${ltr(u.code)} · ${u.projectName}`}
                    </Text>
                    <Text variant="smallStrong" tabular>
                      {u.price > 0 ? `${i.money(u.price)} ${i.t('common.egp')}` : i.t('inv.priceOnRequest')}
                    </Text>
                  </View>
                  <Text variant="small" tone="muted">
                    {matchLine(i, u)}
                  </Text>
                  {matchReasons(i, u).map((r) => (
                    <Text key={r.text} variant="small" tone={r.good ? 'positive' : 'clock'}>
                      {r.text}
                    </Text>
                  ))}
                </Pressable>
                {share ? (
                  <Pressable
                    onPress={() =>
                      void Linking.openURL(
                        `${waLink(lead.client.phone)}?text=${encodeURIComponent(shareText(i, u))}`,
                      )
                    }
                    android_ripple={{ color: c.sunken, borderless: true }}
                    style={s.send}
                    accessibilityRole="button"
                    accessibilityLabel={i.t('match.shareName', { code: u.code, name: lead.client.name })}
                  >
                    <Icon name="message" size={22} color={c.positive} />
                  </Pressable>
                ) : null}
              </View>
            ))}
          </Panel>
        )}
        {m && m.total > m.items.length && step < STEPS.length - 1 ? (
          <Button
            kind="ghost"
            label={i.t('match.more')}
            busy={q.isPlaceholderData}
            onPress={() => setStep(step + 1)}
          />
        ) : null}
      </View>
      <PropertySheet ref={sheet.ref} unit={unit} onClose={sheet.close} />
    </>
  );
}

const s = StyleSheet.create({
  note: { padding: space.md, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center' },
  unit: { flex: 1, minHeight: TAP + 12, paddingVertical: space.md, paddingHorizontal: space.lg, gap: 2 },
  head: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: space.md,
  },
  send: { width: 52, minHeight: TAP, alignItems: 'center', justifyContent: 'center' },
});
