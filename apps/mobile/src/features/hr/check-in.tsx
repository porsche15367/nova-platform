import { fmtClock, fmtDay, fmtTime, type AttendanceToday } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { isolate } from '@/features/leads/lead-text';
import { api } from '@/lib/api';
import { useI18n, type I18n } from '@/lib/i18n';
import { isStaff, useMe } from '@/lib/me';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Notice, Panel } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Text } from '@/ui/text';
import { useHrSave } from './use-hr';
import { NoLocation, whereAmI } from './where';

const EVERY_MS = 5 * 60_000;

export function useMyToday() {
  const staff = isStaff(useMe().data);
  return useQuery({
    queryKey: ['hr', 'today'],
    queryFn: () => api.hr.myToday(),
    enabled: staff,
    refetchInterval: EVERY_MS,
  });
}

/** Checks in or out from where the phone is. */
function useCheck() {
  const save = useHrSave();
  const [denied, setDenied] = useState(false);
  const go = (way: 'in' | 'out') => {
    setDenied(false);
    return save.run(async () => {
      try {
        const here = await whereAmI();
        await (way === 'in' ? api.hr.checkIn(here) : api.hr.checkOut(here));
      } catch (e) {
        setDenied(e instanceof NoLocation && e.why === 'denied');
        throw e;
      }
    });
  };
  return { busy: save.busy, error: save.error, denied, go };
}

function Refusal({ error, denied }: { error: string | null; denied: boolean }) {
  const i = useI18n();
  if (!error) return null;
  return (
    <View style={{ gap: space.sm }}>
      <Notice tone="error" text={error} />
      {denied ? (
        <Button
          kind="secondary"
          label={i.t('mobile.openSettings')}
          onPress={() => void Linking.openSettings()}
        />
      ) : null}
    </View>
  );
}

const awayText = (i: I18n, key: 'awayToday' | 'morning', m: { client: string; at: string }) =>
  i.t(`hr.att.${key}`, { client: isolate(m.client), time: fmtTime(m.at, i.locale) });

/** On the first tab until the person has checked in, and again after work until they check out. */
export function CheckInBar() {
  const c = useColors();
  const i = useI18n();
  const t = useMyToday().data;
  const check = useCheck();
  if (!t?.due) return null;
  const coming = t.due === 'IN';
  return (
    <View style={[s.bar, { backgroundColor: c.clockSoft }]}>
      <Text variant="bodyStrong" tone="clock">
        {i.t(coming ? 'hr.att.dueIn' : 'hr.att.dueOut')}
      </Text>
      {coming && t.away ? (
        <Text variant="small" tone="clock">
          {awayText(i, 'awayToday', t.away)}
        </Text>
      ) : null}
      <Button
        label={i.t(check.busy ? 'hr.att.finding' : coming ? 'hr.att.in' : 'hr.att.out')}
        busy={check.busy}
        haptic
        onPress={() => void check.go(coming ? 'in' : 'out')}
      />
      <Refusal error={check.error} denied={check.denied} />
    </View>
  );
}

function headline(i: I18n, t: AttendanceToday): string {
  if (t.day.checkIn) return i.t('hr.att.inAt', { time: fmtClock(t.day.checkIn, i.locale) });
  if (t.day.state === 'OFF') return i.t('hr.att.offToday');
  if (t.day.state === 'FREE') return i.t('hr.att.neverHint');
  if (t.day.state === 'EXCUSED' || t.day.state === 'LEAVE') return i.t(`hr.att.state.${t.day.state}`);
  return i.t('hr.att.dueIn');
}
function why(i: I18n, t: AttendanceToday): string {
  if (t.day.checkIn) return '';
  if (t.day.leave) return i.t(`hr.time.kind.${t.day.leave}`);
  if (t.day.state === 'EXCUSED' && t.day.meeting) return awayText(i, 'morning', t.day.meeting);
  return t.away ? awayText(i, 'awayToday', t.away) : '';
}

/** Today for an employee: their hours, check in, check out, and the client meeting that excuses them. */
export function CheckInCard() {
  const i = useI18n();
  const t = useMyToday().data;
  const check = useCheck();
  if (!t) return null;
  if (!t.ready)
    return (
      <Panel style={s.card}>
        <Text tone="muted">{i.t('hr.att.notReadyMine')}</Text>
      </Panel>
    );
  if (t.startsOn)
    return (
      <Panel style={s.card}>
        <Text variant="heading">{i.t('hr.att.startsOn', { day: fmtDay(t.startsOn, i.locale) })}</Text>
      </Panel>
    );
  const { checkIn, checkOut, dueIn, dueOut, state } = t.day;
  const note = why(i, t);
  return (
    <Panel style={s.card}>
      <View style={{ gap: 2 }}>
        <Text variant="heading">{headline(i, t)}</Text>
        {checkOut ? (
          <Text variant="heading">{i.t('hr.att.outAt', { time: fmtClock(checkOut, i.locale) })}</Text>
        ) : null}
        {dueIn && dueOut ? (
          <Text variant="small" tone="muted">
            {i.t('hr.att.hours', { from: fmtClock(dueIn, i.locale), to: fmtClock(dueOut, i.locale) })}
          </Text>
        ) : null}
        {note ? <Text variant="small">{note}</Text> : null}
      </View>
      {state !== 'FREE' ? (
        <>
          <Button
            kind={checkIn && t.due !== 'OUT' ? 'secondary' : 'primary'}
            label={i.t(
              check.busy
                ? 'hr.att.finding'
                : !checkIn
                  ? 'hr.att.in'
                  : checkOut
                    ? 'hr.att.outAgain'
                    : 'hr.att.out',
            )}
            busy={check.busy}
            haptic
            onPress={() => void check.go(checkIn ? 'out' : 'in')}
          />
          <Text variant="small" tone="muted">
            {i.t('hr.att.privacy')}
          </Text>
        </>
      ) : null}
      <Refusal error={check.error} denied={check.denied} />
    </Panel>
  );
}

const s = StyleSheet.create({
  bar: {
    marginHorizontal: space.lg,
    marginTop: space.md,
    padding: space.md,
    gap: space.sm,
    borderRadius: radius.panel,
  },
  card: { marginHorizontal: space.lg, marginTop: space.lg, padding: space.lg, gap: space.md },
});
