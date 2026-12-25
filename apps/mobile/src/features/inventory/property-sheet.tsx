import { planSummary, type PropertyItem } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { forwardRef } from 'react';
import { Linking, View } from 'react-native';
import { ReservationEnd } from '@/features/deals/reservation';
import { api } from '@/lib/api';
import { useI18n, type I18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Badge, InfoList, ltr, Panel, SectionTitle } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Sheet, type SheetRef } from '@/ui/sheet';
import { Text } from '@/ui/text';

/** A short message a salesman can send a client: only what a client may know. Same lines as the web. */
export function shareText(
  i: I18n,
  u: PropertyItem,
  p?: { location: string | null; deliveryYear: number | null },
) {
  const lines = [
    i.t('inv.waIntro'),
    `${u.projectName} · ${u.developerName}`,
    `${i.t('inv.waUnit', { code: u.code })} · ${i.t(`types.${u.propertyType}`)}`,
    u.areaSqm ? `${i.t('inv.area')}: ${i.num(u.areaSqm)} ${i.t('inv.sqm')}` : null,
    u.rooms != null || u.bathrooms != null
      ? `${i.t('inv.roomsBaths')}: ${u.rooms ?? '—'} / ${u.bathrooms ?? '—'}`
      : null,
    u.floor != null ? `${i.t('inv.floor')}: ${u.floor === 0 ? i.t('inv.ground') : u.floor}` : null,
    u.finishing ? `${i.t('inv.finishing')}: ${i.t(`finishing.${u.finishing}`)}` : null,
    p?.location ? `${i.t('inv.location')}: ${p.location}` : null,
    p?.deliveryYear ? `${i.t('inv.deliveryYear')}: ${p.deliveryYear}` : null,
    u.price > 0 ? i.t('inv.waPrice', { p: i.num(u.price) }) : i.t('inv.priceOnRequest'),
  ];
  return lines.filter(Boolean).join('\n');
}

/** Everything known about one unit and its project, in a bottom sheet. Available units can be shared on WhatsApp. */
export const PropertySheet = forwardRef<SheetRef, { unit: PropertyItem | null; onClose: () => void }>(
  function PropertySheet({ unit: u, onClose }, ref) {
    const c = useColors();
    const i = useI18n();
    const project = useQuery({
      queryKey: ['inv-project', u?.projectId],
      queryFn: async () => (await api.inventory.projects({ id: u!.projectId, limit: 1 })).items[0] ?? null,
      enabled: !!u,
    });
    const plans = useQuery({
      queryKey: ['project-plans', u?.projectId],
      queryFn: () => api.plans.forProject(u!.projectId),
      enabled: !!u,
    });
    const held = useQuery({
      queryKey: ['inv-holder', u?.id],
      queryFn: () => api.inventory.holder(u!.id),
      enabled: !!u && u.status !== 'AVAILABLE',
    });
    const tone = {
      AVAILABLE: [c.positiveSoft, c.positive],
      RESERVED: [c.eoiSoft, c.eoi],
      SOLD: [c.sunken, c.inkMuted],
    } as const;
    const p = project.data;
    const h = held.data?.holder;
    return (
      <Sheet
        ref={ref}
        title={u ? `${ltr(u.code)} · ${i.t(`types.${u.propertyType}`)}` : ''}
        snapPoints={['85%']}
        footer={
          u && u.status === 'AVAILABLE' ? (
            <Button
              kind="secondary"
              icon="message"
              label={i.t('inv.shareWa')}
              grow
              onPress={() =>
                void Linking.openURL(
                  `https://wa.me/?text=${encodeURIComponent(shareText(i, u, p ?? undefined))}`,
                )
              }
            />
          ) : undefined
        }
      >
        {u ? (
          <>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: space.md,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text variant="title" tabular>
                  {u.price > 0 ? `${i.num(u.price)} ${i.t('common.egp')}` : i.t('inv.priceOnRequest')}
                </Text>
                {u.areaSqm && u.price > 0 ? (
                  <Text variant="small" tone="muted" tabular>
                    {i.t('inv.perSqm', { n: i.num(Math.round(u.price / u.areaSqm)) })}
                  </Text>
                ) : null}
              </View>
              <Badge label={i.t(`propStatus.${u.status}`)} bg={tone[u.status][0]} fg={tone[u.status][1]} />
            </View>
            {h ? (
              <Panel style={{ padding: space.md, gap: space.sm, backgroundColor: c.sunken }}>
                <Text variant="bodyStrong">
                  {i.t(u.status === 'SOLD' ? 'inv.soldThrough' : 'inv.reservedThrough', {
                    client: h.clientName,
                  })}
                </Text>
                <Text
                  variant="small"
                  tone="muted"
                >{`${h.salesmanName} · ${i.t(`actions.${h.kind}`)} · ${i.num(h.value)} ${i.t('common.egp')} · ${i.t(`finance.${h.financeStatus}`)}`}</Text>
                {h.expiresOn ? <ReservationEnd expiresOn={h.expiresOn} /> : null}
                {h.canOpenLead ? (
                  <Button
                    kind="secondary"
                    label={i.t('inv.openLead')}
                    onPress={() => {
                      onClose();
                      router.push({ pathname: '/lead/[id]', params: { id: h.leadId } });
                    }}
                  />
                ) : null}
              </Panel>
            ) : held.data?.elsewhere ? (
              <Text tone="muted">{i.t('inv.heldElsewhere')}</Text>
            ) : null}
            <View style={{ marginHorizontal: -space.lg }}>
              <SectionTitle>{i.t('inv.theUnit')}</SectionTitle>
            </View>
            <InfoList
              rows={[
                [i.t('inv.unitCode'), ltr(u.code)],
                [i.t('inv.building'), u.building || '—'],
                [
                  i.t('inv.floor'),
                  u.floor === 0 ? i.t('inv.ground') : u.floor != null ? String(u.floor) : '—',
                ],
                [i.t('inv.area'), u.areaSqm ? `${i.num(u.areaSqm)} ${i.t('inv.sqm')}` : '—'],
                [i.t('inv.roomsBaths'), `${u.rooms ?? '—'} / ${u.bathrooms ?? '—'}`],
                [i.t('inv.finishing'), u.finishing ? i.t(`finishing.${u.finishing}`) : '—'],
                ...(u.notes ? ([[i.t('inv.notes'), u.notes]] as Array<[string, string]>) : []),
                [i.t('inv.updated'), i.ago(u.updatedAt)],
              ]}
            />
            <View style={{ marginHorizontal: -space.lg }}>
              <SectionTitle>{i.t('inv.theProject')}</SectionTitle>
            </View>
            <InfoList
              rows={[
                [i.t('inv.project'), u.projectName],
                [i.t('inv.developer'), u.developerName],
                [i.t('inv.location'), p?.location || '—'],
                [i.t('inv.deliveryYear'), p?.deliveryYear ? String(p.deliveryYear) : '—'],
                ...(p
                  ? ([
                      [i.t('inv.inProject'), i.t('inv.availableOf', { a: p.available, n: p.properties })],
                    ] as Array<[string, string]>)
                  : []),
              ]}
            />
            {plans.data?.some((x) => x.active) ? (
              <>
                <View style={{ marginHorizontal: -space.lg }}>
                  <SectionTitle>{i.t('plans.ofProject')}</SectionTitle>
                </View>
                {plans.data
                  .filter((x) => x.active)
                  .map((x) => (
                    <View key={x.id} style={{ gap: 2 }}>
                      <Text variant="bodyStrong">{x.name}</Text>
                      <Text variant="small" tone="muted">
                        {planSummary(i, x.steps)}
                      </Text>
                    </View>
                  ))}
              </>
            ) : null}
          </>
        ) : null}
      </Sheet>
    );
  },
);
