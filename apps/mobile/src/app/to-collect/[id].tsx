import {
  collectionEventText,
  fmtDay,
  fmtEgp,
  fmtPercent,
  installmentState,
  paidShare,
  type ClientPayment,
  type CollectionDetail,
} from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, API_URL, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { rolesOf, useMe } from '@/lib/me';
import { space } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { useColors } from '@/lib/use-theme';
import { Badge, InfoList, ltr, Notice, Panel, SectionTitle, StateView } from '@/ui/bits';
import { Button } from '@/ui/button';
import { endGap, useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';
import { useToast } from '@/ui/toast';
import { FollowSheet, PaidSheet, RemindSheet, RemoveSheet } from '@/features/collect/collect-sheets';
import { dayOf, lateText, unitLine } from '@/features/collect/collect-text';
import { dealKey } from '@/features/collect/use-collect';
import { isolate } from '@/features/leads/lead-text';

/** Payments of the plan shown before "Show all": the next ones that matter. */
const PLAN_PREVIEW = 5;

/**
 * One deal's collection: has the client paid the developer, or when should Nova ask again. The accountant answers
 * from the bar at the bottom; the CEO and the GM read.
 */
export default function CollectDeal() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const i = useI18n();
  const insets = useSafeAreaInsets();
  const canWrite = rolesOf(useMe().data).includes('FINANCE');
  const paid = useSheet();
  const later = useSheet();
  const follow = useSheet();
  const remove = useSheet();
  const [removing, setRemoving] = useState<ClientPayment | null>(null);
  const q = useQuery({ queryKey: dealKey(id), queryFn: () => api.collections.get(id) });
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

  const egp = (n: number) => `${ltr(fmtEgp(n))} ${i.t('common.egp')}`;
  const bar = canWrite && d.planStatus !== 'MISSING';
  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: (bar ? 96 : space.xl) + insets.bottom }}
        refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
      >
        <View style={s.top}>
          <Text variant="title">{d.clientName}</Text>
          <Text tone="muted">{unitLine(d)}</Text>
          <Text variant="small" tone="muted">
            {`${i.t('roles.SALESMAN')}: ${isolate(d.salesmanName)}`}
          </Text>
        </View>

        <View style={[s.pad, { gap: space.md }]}>
          <Status d={d} />
          {d.open && d.planStatus === 'READY' ? (
            <Notice
              tone="warn"
              text={`${i.t('collect.uncheckedPlan')}${canWrite ? ` ${i.t('mobile.checkPlanOnWeb')}` : ''}`}
            />
          ) : null}
          <InfoList
            rows={[
              [i.t('collect.price'), egp(d.price)],
              [i.t('collect.paidOf', { p: fmtPercent(paidShare(d)) }), egp(d.paid)],
            ]}
          />
          <View style={s.follow}>
            <Text style={{ flex: 1 }}>{i.t('collect.followed', { p: fmtPercent(d.followPercent) })}</Text>
            {canWrite ? (
              <Button
                kind="ghost"
                label={i.t('collect.change')}
                accessibilityHint={i.t('collect.follow')}
                onPress={follow.open}
              />
            ) : null}
          </View>
        </View>

        <SectionTitle>{i.t('collect.payments')}</SectionTitle>
        <View style={s.pad}>
          <Panel>
            {d.payments.length ? (
              d.payments.map((p, k) => (
                <Payment
                  key={p.id}
                  p={p}
                  first={!k}
                  onRemove={
                    canWrite && !p.removed
                      ? () => {
                          setRemoving(p);
                          remove.open();
                        }
                      : undefined
                  }
                />
              ))
            ) : (
              <Text tone="muted" style={s.row}>
                {i.t('collect.noPayments')}
              </Text>
            )}
          </Panel>
        </View>

        <SectionTitle>{i.t('collect.installments')}</SectionTitle>
        <View style={s.pad}>
          <Plan d={d} />
        </View>

        {d.history.length ? (
          <>
            <SectionTitle>{i.t('collect.history')}</SectionTitle>
            <View style={s.pad}>
              <Panel>
                {d.history.map((e, k) => (
                  <View key={e.id} style={[s.row, k > 0 && [s.line, { borderTopColor: c.line }]]}>
                    <Text>{collectionEventText(i, e)}</Text>
                    <Text variant="small" tone="muted">
                      {i.t('collect.by', { name: isolate(e.byName), at: i.dt(e.at) })}
                    </Text>
                  </View>
                ))}
              </Panel>
            </View>
          </>
        ) : null}
      </ScrollView>

      {bar ? (
        <View
          style={[
            s.bar,
            { backgroundColor: c.surface, borderTopColor: c.line, paddingBottom: endGap(insets.bottom) },
          ]}
        >
          {d.open && d.next ? (
            <Button kind="secondary" label={i.t('collect.notYet')} onPress={later.open} grow />
          ) : null}
          <Button
            label={i.t(d.open ? 'collect.yes' : 'collect.recordTitle')}
            onPress={paid.open}
            grow
            haptic
          />
        </View>
      ) : null}
      {canWrite ? (
        <>
          <PaidSheet ref={paid.ref} deal={d} onClose={paid.close} />
          <RemindSheet ref={later.ref} deal={d} onClose={later.close} />
          <FollowSheet ref={follow.ref} deal={d} onClose={follow.close} />
          <RemoveSheet ref={remove.ref} deal={d} payment={removing} onClose={remove.close} />
        </>
      ) : null}
    </View>
  );
}

/** The question for today: what is due, how late it is, and the reminder already set. */
function Status({ d }: { d: CollectionDetail }) {
  const c = useColors();
  const i = useI18n();
  if (!d.open)
    return (
      <Panel style={s.row}>
        <Text variant="bodyStrong">
          {i.t(paidShare(d) >= d.followPercent ? 'collect.done' : 'collect.closed')}
        </Text>
      </Panel>
    );
  if (!d.next)
    return (
      <Panel style={s.row}>
        <Text>{i.t('collect.noPlan')}</Text>
      </Panel>
    );
  const late = lateText(i, d.next.daysLate);
  return (
    <Panel style={[s.row, { borderColor: late ? c.urgent : c.line }]}>
      <Text variant="heading">{i.t('collect.question')}</Text>
      <Text tabular>
        {i.t('collect.nextDue', {
          amount: ltr(fmtEgp(d.next.amount)),
          day: fmtDay(d.next.dueDate, i.locale),
        })}
      </Text>
      {late ? (
        <Text variant="bodyStrong" tone="urgent">
          {late}
        </Text>
      ) : null}
      {d.remind ? (
        <Text variant="small" tone="muted">
          {i.t('collect.remindOn', { at: i.dt(d.remind.at), reason: isolate(d.remind.reason) })}
        </Text>
      ) : null}
    </Panel>
  );
}

function Payment({ p, first, onRemove }: { p: ClientPayment; first: boolean; onRemove?: () => void }) {
  const c = useColors();
  const i = useI18n();
  async function openProof() {
    try {
      const { url } = await api.attachments.url(p.proofId);
      // Local storage answers with a path on the API's own host.
      await Linking.openURL(url.startsWith('/') ? API_URL.replace(/\/api\/?$/, '') + url : url);
    } catch (e) {
      useToast.getState().show(errorText(e, i.t('common.error')), 'error');
    }
  }
  return (
    <View style={[s.row, !first && [s.line, { borderTopColor: c.line }]]}>
      <Text tabular>
        <Text
          variant="bodyStrong"
          tabular
          style={p.removed ? { textDecorationLine: 'line-through' } : undefined}
        >
          {`${ltr(fmtEgp(p.amount))} ${i.t('common.egp')}`}
        </Text>
        {` · ${fmtDay(p.paidOn, i.locale)}`}
      </Text>
      <Text variant="small" tone="muted">
        {i.t('collect.by', { name: isolate(p.byName), at: i.dt(p.createdAt) })}
      </Text>
      {p.note ? <Text variant="small">{p.note}</Text> : null}
      {p.removed ? (
        <Text variant="small" tone="urgent">
          {i.t('collect.removed', { name: isolate(p.removed.byName), reason: isolate(p.removed.reason) })}
        </Text>
      ) : null}
      <View style={s.links}>
        <Button kind="secondary" label={i.t('collect.openProof')} onPress={() => void openProof()} />
        {onRemove ? <Button kind="move" label={i.t('collect.remove')} onPress={onRemove} /> : null}
      </View>
    </View>
  );
}

/** The payment plan, from the first payment not finished yet; a long one opens in full on request. */
function Plan({ d }: { d: CollectionDetail }) {
  const c = useColors();
  const i = useI18n();
  const [all, setAll] = useState(false);
  const today = dayOf(new Date());
  if (!d.installments.length)
    return (
      <Panel style={s.row}>
        <Text tone="muted">{i.t('collect.noPlan')}</Text>
      </Panel>
    );
  const total = d.installments.length;
  const next = d.installments.findIndex((x) => x.paid < x.amount);
  const from = Math.max(0, Math.min(next < 0 ? total : next, total - PLAN_PREVIEW));
  const shown = all ? d.installments : d.installments.slice(from, from + PLAN_PREVIEW);
  const tone = {
    paid: [c.positiveSoft, c.positive],
    part: [c.clockSoft, c.clockInk],
    late: [c.urgentSoft, c.urgent],
    ahead: [c.sunken, c.inkMuted],
  };
  return (
    <Panel>
      {shown.map((x, k) => {
        const st = installmentState(x, today);
        return (
          <View key={x.position} style={[s.row, s.step, k > 0 && [s.line, { borderTopColor: c.line }]]}>
            <View style={{ flex: 1 }}>
              <Text tabular>{ltr(fmtEgp(x.amount))}</Text>
              <Text variant="small" tone="muted" tabular>
                {`${fmtDay(x.dueDate, i.locale)} · ${ltr(`${fmtPercent(x.percent)}%`)}`}
              </Text>
            </View>
            <Badge label={i.t(`collect.status.${st}`)} bg={tone[st][0]!} fg={tone[st][1]!} />
          </View>
        );
      })}
      {shown.length < total ? (
        <Button
          kind="ghost"
          label={i.t('mobile.showAllPayments', { n: total })}
          onPress={() => setAll(true)}
        />
      ) : null}
    </Panel>
  );
}

const s = StyleSheet.create({
  top: { gap: 2, padding: space.lg },
  pad: { paddingHorizontal: space.lg },
  row: { gap: 4, paddingHorizontal: space.lg, paddingVertical: space.md },
  line: { borderTopWidth: StyleSheet.hairlineWidth },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  follow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingTop: space.xs },
  bar: {
    position: 'absolute',
    start: 0,
    end: 0,
    bottom: 0,
    flexDirection: 'row',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
