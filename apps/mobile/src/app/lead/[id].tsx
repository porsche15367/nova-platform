import { REFERRAL_EDITORS, type LeadDetail, type LeadReservation } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { rolesOf, useMe } from '@/lib/me';
import { MoveLead } from '@/features/leads/move-lead';
import { RECYCLABLE_STATUSES } from '@nova/shared';
import { space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import {
  budget,
  fmtPhone,
  historyLine,
  isolate,
  nextLine,
  telLink,
  waLink,
  want,
} from '@/features/leads/lead-text';
import { ExtendReservation, ReservationCard } from '@/features/deals/reservation';
import { MatchingUnits } from '@/features/leads/matching-units';
import { EditReferrer } from '@/features/leads/referrer';
import { RecordOutcome } from '@/features/leads/record-outcome';
import { InfoList, ltr, Panel, ResponseClock, SectionTitle, StateView, StatusBadge } from '@/ui/bits';
import { Button } from '@/ui/button';
import { endGap, useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';
import { useToast } from '@/ui/toast';
import { usePullRefresh } from '@/lib/use-pull-refresh';

/**
 * One lead on its own screen: the details, your last action and note, the client's other requests, and for
 * managers the history. A bar fixed to the bottom holds Call, WhatsApp and Record outcome.
 */
export default function LeadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const i = useI18n();
  const insets = useSafeAreaInsets();
  const me = useMe().data;
  const roles = rolesOf(me);
  const rules = useQuery({
    queryKey: ['rules'],
    queryFn: () => api.settings.rules(),
    staleTime: 10 * 60_000,
  });
  const mover = useSheet();
  const sheet = useSheet();
  const extender = useSheet();
  const referring = useSheet();
  const [extending, setExtending] = useState<LeadReservation | null>(null);
  const lead = useQuery({ queryKey: ['lead', id], queryFn: () => api.leads.get(id) });
  const pull = usePullRefresh(() => lead.refetch());
  const l = lead.data;

  if (!l)
    return (
      <StateView
        loading={lead.isLoading}
        error={lead.error ? errorText(lead.error, i.t('common.error')) : null}
        onRetry={() => void lead.refetch()}
      />
    );

  const holds = !!me && l.holder?.id === me.id;
  // A salesman records outcomes on their own lead. A manager who holds one (an auto-switch sent it up) moves it on.
  const mine = holds && l.stage === 'SALESMAN';
  // Managers move a lead on, or recycle a Not interested / Not reachable one when the company's rules allow it.
  const closed = RECYCLABLE_STATUSES.includes(l.status);
  const canMove =
    !mine &&
    !!l.holder &&
    l.stage !== 'OPERATIONS' &&
    (closed
      ? roles.includes('CEO') || roles.some((r) => (rules.data?.recycleRoles ?? []).includes(r as never))
      : roles.some((r) => ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'].includes(r)));
  const phone = l.client.phone;
  const rows: Array<[string, string]> = [
    [i.t('leads.lookingFor'), want(i, l)],
    [i.t('leads.budget'), budget(i, l) ?? '—'],
    [i.t('intake.rooms') + ' / ' + i.t('intake.baths'), `${l.rooms ?? '—'} / ${l.bathrooms ?? '—'}`],
    [i.t('leads.developer'), l.developer ? isolate(l.developer) : '—'],
    [i.t('common.source'), i.t(`sources.${l.source}`)],
    [i.t('mobile.assignedToYou'), l.assignedAt ? i.dt(l.assignedAt) : '—'],
  ];
  if (l.holder && !holds) rows.push([i.t('common.holder'), l.holder.name]);
  if (l.campaign) rows.push([i.t('campaigns.campaign'), isolate(l.campaign.name)]);
  if (l.notReachableCount) rows.push([i.t('lost.attemptsLabel'), String(l.notReachableCount)]);
  if (l.lostReason) rows.push([i.t('lost.reason'), i.t(`lost.reasons.${l.lostReason}`)]);
  if (l.note) rows.push([i.t('leads.note'), l.note]);

  // The server leaves the referrer out for people who may not see it.
  const showReferrer = l.referrer !== undefined && (!!l.referrer || l.source === 'REFERRAL');
  const canSetReferrer =
    showReferrer && roles.some((r) => (REFERRAL_EDITORS as readonly string[]).includes(r));
  const saved = (close: () => void) => (msg: string) => {
    close();
    useToast.getState().show(msg);
  };

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: i.t('mobile.lead') }} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: (mine || canMove ? 96 : space.xl) + insets.bottom }}
        refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
      >
        <View style={s.top}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text variant="title">{l.client.name}</Text>
            <Text
              tone="muted"
              tabular
              onPress={() => void Linking.openURL(telLink(phone))}
              accessibilityRole="link"
              accessibilityHint={i.t('leads.call')}
            >
              {ltr(fmtPhone(phone))}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 6 }}>
            <StatusBadge status={l.status} />
            {/* Any lead on the clock shows it: a moved lead keeps its status and gets a fresh clock. */}
            {l.clockDeadline ? <ResponseClock deadline={l.clockDeadline} assignedAt={l.assignedAt} /> : null}
          </View>
        </View>
        {(l.status === 'CALL_BACK' || l.status === 'MEETING') && nextLine(i, l) ? (
          <View style={s.pad}>
            <Panel style={{ padding: space.md, backgroundColor: c.clockSoft, borderColor: c.clockSoft }}>
              <Text variant="bodyStrong" tone="clock">
                {nextLine(i, l)}
              </Text>
            </Panel>
          </View>
        ) : null}

        {l.reservations?.length ? (
          <>
            <SectionTitle>{i.t('reserve.title')}</SectionTitle>
            <View style={[s.pad, { gap: space.sm }]}>
              {l.reservations.map((r) => (
                <ReservationCard
                  key={r.dealId}
                  r={r}
                  onExtend={() => {
                    setExtending(r);
                    extender.open();
                  }}
                />
              ))}
              {mine ? (
                <Text variant="small" tone="muted">
                  {i.t('reserve.askMore')}
                </Text>
              ) : null}
            </View>
          </>
        ) : null}

        <SectionTitle>{i.t('leads.lastAction')}</SectionTitle>
        <View style={s.pad}>
          <LastAction lead={l} />
        </View>

        <SectionTitle>{i.t('common.request')}</SectionTitle>
        <View style={s.pad}>
          <InfoList rows={rows} />
        </View>

        {showReferrer ? (
          <>
            <SectionTitle>{i.t('refer.title')}</SectionTitle>
            <View style={s.pad}>
              <Panel style={s.referrer}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant={l.referrer ? 'bodyStrong' : 'body'} tone={l.referrer ? 'ink' : 'muted'}>
                    {l.referrer?.name ?? i.t('refer.none')}
                  </Text>
                  {l.referrer ? (
                    <Text variant="small" tone="muted">
                      {[
                        i.t(`refer.kinds.${l.referrer.kind}`),
                        l.referrer.phone ? ltr(fmtPhone(l.referrer.phone)) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  ) : null}
                </View>
                {canSetReferrer ? (
                  <Button
                    kind="secondary"
                    label={i.t(l.referrer ? 'refer.change' : 'refer.add')}
                    onPress={referring.open}
                    accessibilityHint={i.t('refer.changeTitle')}
                  />
                ) : null}
              </Panel>
            </View>
          </>
        ) : null}

        <MatchingUnits lead={l} share={holds} />

        {l.otherRequests.length ? (
          <>
            <SectionTitle>{i.t('leads.otherRequests')}</SectionTitle>
            <View style={s.pad}>
              <InfoList
                rows={l.otherRequests.map((r) => [
                  r.propertyType ? i.t(`types.${r.propertyType}`) : i.t('common.request'),
                  `${i.t(`actions.${r.status}`)}${r.holder ? ` · ${r.holder.name}` : ''}`,
                ])}
              />
            </View>
          </>
        ) : null}

        {l.history?.length ? (
          <>
            <SectionTitle>{i.t('history.title')}</SectionTitle>
            <View style={s.pad}>
              <InfoList
                rows={l.history
                  .slice()
                  .reverse()
                  .map((e) => [i.dt(e.createdAt), historyLine(i, e)])}
              />
            </View>
          </>
        ) : null}
      </ScrollView>

      {mine ? (
        <View
          style={[
            s.bar,
            { backgroundColor: c.surface, borderTopColor: c.line, paddingBottom: endGap(insets.bottom) },
          ]}
        >
          <Button
            kind="secondary"
            stacked
            icon="phone"
            label={i.t('leads.call')}
            onPress={() => void Linking.openURL(telLink(phone))}
            accessibilityLabel={i.t('leads.callName', { name: l.client.name })}
          />
          <Button
            kind="secondary"
            stacked
            icon="message"
            label={i.t('leads.whatsapp')}
            onPress={() => void Linking.openURL(waLink(phone))}
            accessibilityLabel={i.t('leads.waName', { name: l.client.name })}
          />
          <Button label={i.t('leads.record')} onPress={sheet.open} grow haptic />
        </View>
      ) : null}
      {canMove ? (
        <View
          style={[
            s.bar,
            { backgroundColor: c.surface, borderTopColor: c.line, paddingBottom: endGap(insets.bottom) },
          ]}
        >
          <Button
            kind="move"
            label={i.t(closed ? 'common.recycle' : 'common.moveLead')}
            onPress={mover.open}
            grow
            haptic
          />
        </View>
      ) : null}
      {l.reservations?.some((r) => r.canExtend) ? (
        <ExtendReservation
          ref={extender.ref}
          reservation={extending}
          onCancel={extender.close}
          onSaved={saved(extender.close)}
        />
      ) : null}
      {canSetReferrer ? (
        <EditReferrer
          ref={referring.ref}
          leadId={l.id}
          referrer={l.referrer}
          onCancel={referring.close}
          onSaved={saved(referring.close)}
        />
      ) : null}
      {canMove ? (
        <MoveLead
          ref={mover.ref}
          lead={l}
          onCancel={mover.close}
          onDone={(msg) => {
            mover.close();
            useToast.getState().show(msg);
            void lead.refetch();
          }}
        />
      ) : null}
      {mine ? (
        <RecordOutcome
          ref={sheet.ref}
          lead={l}
          onCancel={sheet.close}
          onSaved={(msg) => {
            sheet.close();
            useToast.getState().show(msg);
            router.back();
          }}
        />
      ) : null}
    </View>
  );
}

function LastAction({ lead }: { lead: LeadDetail }) {
  const i = useI18n();
  const a = lead.lastOwnAction;
  if (!a)
    return (
      <Panel style={{ padding: space.md }}>
        <Text tone="muted">{i.t('leads.noOwnAction')}</Text>
      </Panel>
    );
  return (
    <Panel style={{ padding: space.md, gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <StatusBadge status={a.action} />
        <Text variant="small" tone="muted">
          {i.dt(a.createdAt)}
        </Text>
      </View>
      {a.lostReason ? <Text>{i.t(`lost.reasons.${a.lostReason}`)}</Text> : null}
      {a.note ? <Text>{a.note}</Text> : null}
    </Panel>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', gap: space.md, padding: space.lg, alignItems: 'flex-start' },
  pad: { paddingHorizontal: space.lg },
  referrer: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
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
