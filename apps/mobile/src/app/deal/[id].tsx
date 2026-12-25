import {
  fmtDay,
  fmtEgp,
  fmtPercent,
  reservationState,
  valueGap,
  type DealItem,
  type DealPage,
} from '@nova/shared';
import { useQuery, type InfiniteData } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';
import { Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { localDay, ReservationEnd } from '@/features/deals/reservation';
import { isolate } from '@/features/leads/lead-text';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { queryClient } from '@/lib/query';
import { space } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { useColors } from '@/lib/use-theme';
import { Badge, InfoList, ltr, Notice, SectionTitle, StateView, StatusBadge } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Text } from '@/ui/text';
import { useToast } from '@/ui/toast';

/** The deal as My deals listed it: it knows the reservations behind a done deal, which the plan does not. */
function listed(id: string): DealItem | undefined {
  return queryClient
    .getQueryData<InfiniteData<DealPage>>(['deals', 'mine'])
    ?.pages.flatMap((p) => p.items)
    .find((d) => d.id === id);
}

/** One deal: what was sold, its contract pages, the reservation it grew from, and what the client pays when. */
export default function Deal() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const i = useI18n();
  const q = useQuery({ queryKey: ['deals', 'plan', id], queryFn: () => api.plans.ofDeal(id) });
  const pull = usePullRefresh(() => q.refetch());
  const d = q.data;
  if (!d)
    return (
      <StateView
        loading={q.isLoading}
        error={q.error ? errorText(q.error, i.t('common.error')) : null}
        onRetry={() => void q.refetch()}
      />
    );
  const row = listed(id);
  const gap = row ? valueGap(d.value, row.listPrice) : null;
  const plan = d.versions[0];
  const tone = {
    MISSING: [c.clockSoft, c.clockInk],
    READY: [c.actionSoft, c.action],
    CHECKED: [c.positiveSoft, c.positive],
    RETURNED: [c.urgentSoft, c.urgent],
  }[d.status] as [string, string];

  async function openPage(pageId: string) {
    try {
      await Linking.openURL((await api.attachments.url(pageId)).url);
    } catch (e) {
      useToast.getState().show(errorText(e, i.t('mobile.pageFailed')));
    }
  }
  const pages = (list: Array<{ id: string; pageNo: number }>, word: string) => (
    <View style={s.pages}>
      {list.map((p) => (
        <Button
          key={p.id}
          kind="secondary"
          label={String(p.pageNo)}
          accessibilityLabel={i.t(word, { n: p.pageNo })}
          onPress={() => void openPage(p.id)}
        />
      ))}
    </View>
  );

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: space.xl }}
      refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
    >
      <View style={s.top}>
        <Text variant="title" style={{ flex: 1 }}>
          {d.clientName}
        </Text>
        <StatusBadge status={d.kind} />
      </View>
      <View style={s.pad}>
        <InfoList
          rows={[
            [
              i.t('plans.unit'),
              [ltr(d.unit), d.project ? isolate(d.project) : null].filter(Boolean).join(' · '),
            ],
            [
              i.t('plans.dealValue'),
              [
                `${i.num(d.value)} ${i.t('common.egp')}`,
                gap !== null ? i.t(gap < 0 ? 'gap.below' : 'gap.above', { n: Math.abs(gap) }) : null,
              ]
                .filter(Boolean)
                .join(' · '),
            ],
            [i.t('common.status'), i.t(`finance.${d.financeStatus}`)],
            [i.t('common.added'), i.dt(d.createdAt)],
            ...(row?.expiresOn && reservationState(row, localDay())
              ? ([[i.t('reserve.title'), <ReservationEnd key="end" expiresOn={row.expiresOn} />]] as Array<
                  [string, ReactNode]
                >)
              : []),
          ]}
        />
        {row ? (
          <Button
            kind="secondary"
            label={i.t('mobile.openLead')}
            onPress={() => router.push({ pathname: '/lead/[id]', params: { id: row.leadId } })}
          />
        ) : null}
      </View>

      {d.contractPages.length ? (
        <>
          <SectionTitle>{i.t('plans.contract')}</SectionTitle>
          {pages(d.contractPages, 'plans.page')}
        </>
      ) : null}
      {row?.reservations.map((r) => (
        <View key={r.id}>
          <SectionTitle>
            {i.t('deals.reservedOn', { at: i.dt(r.createdAt), value: i.money(r.value) })}
          </SectionTitle>
          {pages(r.contractPages, 'deals.reservationPage')}
        </View>
      ))}

      <SectionTitle>{i.t('plans.pick')}</SectionTitle>
      <View style={s.pad}>
        <Badge label={i.t(`plans.status.${d.status}`)} bg={tone[0]} fg={tone[1]} />
        {d.note ? <Notice tone="warn" text={d.note} /> : null}
        {plan ? (
          <>
            <Text variant="bodyStrong">{plan.name}</Text>
            <Text variant="small" tone="muted">
              {`${i.t('plans.contractDate')}: ${fmtDay(plan.contractDate, i.locale)}`}
            </Text>
            <InfoList
              rows={plan.installments.map((x) => [
                fmtDay(x.dueDate, i.locale),
                <View key={x.position} style={s.pay}>
                  <Text tabular>{`${ltr(fmtEgp(x.amount))} ${i.t('common.egp')}`}</Text>
                  <Text variant="small" tone="muted" tabular>
                    {ltr(`${fmtPercent(x.percent)}%`)}
                  </Text>
                </View>,
              ])}
            />
          </>
        ) : (
          <Text tone="muted">{i.t('plans.waiting')}</Text>
        )}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', gap: space.md, padding: space.lg, alignItems: 'center' },
  pad: { paddingHorizontal: space.lg, gap: space.sm },
  pages: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingHorizontal: space.lg },
  pay: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
});
