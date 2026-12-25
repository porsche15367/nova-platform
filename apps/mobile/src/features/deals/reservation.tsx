import { dayAfter, fmtDay, RESERVATION_MAX_DAYS, reservationState, type LeadReservation } from '@nova/shared';
import { forwardRef, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, errorText, refusal } from '@/lib/api';
import { useI18n, type I18n } from '@/lib/i18n';
import { refreshLeads } from '@/lib/query';
import { space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { DateTimeField } from '@/features/leads/date-time-field';
import { Badge, ltr, Notice, Panel, useNow } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';
import { Sheet, type SheetRef } from '@/ui/sheet';
import { Text } from '@/ui/text';

/** A moment as this phone's calendar day, YYYY-MM-DD. */
export const localDay = (d: Date | number = new Date()) => new Date(d).toLocaleDateString('en-CA');
/** A calendar day as a moment in the middle of it, for the date pickers. */
const noon = (day: string) => new Date(`${day}T12:00:00`);

/** "Ends 8 Jan", "Ends today" or "Ended 2 Jan". */
export function reservationLabel(i: I18n, expiresOn: string, today: string) {
  if (expiresOn === today) return i.t('reserve.endsToday');
  return i.t(expiresOn < today ? 'reserve.ended' : 'reserve.ends', { day: fmtDay(expiresOn, i.locale) });
}

/** When a live reservation ends, in words and colour. */
export function ReservationEnd({ expiresOn }: { expiresOn: string }) {
  const c = useColors();
  const i = useI18n();
  const today = localDay(useNow(60_000));
  const state = reservationState({ kind: 'RESERVATION', financeStatus: 'IN_REVIEW', expiresOn }, today);
  const [bg, fg] =
    state === 'ENDED'
      ? [c.urgentSoft, c.urgent]
      : state === 'ENDING'
        ? [c.clockSoft, c.clockInk]
        : [c.sunken, c.ink];
  return <Badge label={reservationLabel(i, expiresOn, today)} bg={bg} fg={fg} />;
}

/** One reservation on a lead: the unit, its last day, and Extend for the people who may. */
export function ReservationCard({ r, onExtend }: { r: LeadReservation; onExtend: () => void }) {
  const i = useI18n();
  return (
    <Panel style={s.card}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text variant="bodyStrong">{ltr(r.unit)}</Text>
        {r.project ? (
          <Text variant="small" tone="muted">
            {r.project}
          </Text>
        ) : null}
        <ReservationEnd expiresOn={r.expiresOn} />
      </View>
      {r.canExtend ? (
        <Button
          kind="secondary"
          label={i.t('reserve.extend')}
          onPress={onExtend}
          accessibilityLabel={i.t('reserve.extendTitle', { unit: r.unit })}
        />
      ) : null}
    </Panel>
  );
}

/** Why the new last day can't be saved, in words, or null when it can. Same rules as the web and the server. */
export function extendProblem(i: I18n, until: string, reason: string, today: string): string | null {
  const err = (k: string) => i.t(`reserve.err.${k}`, { n: RESERVATION_MAX_DAYS });
  if (until <= today) return err('EXTEND_PAST');
  if (until > dayAfter(today, RESERVATION_MAX_DAYS)) return err('EXTEND_FAR');
  if (reason.trim().length < 3) return err('reason');
  return null;
}

interface ExtendProps {
  reservation: LeadReservation | null;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

/** Gives a client more time on a reservation: a new last day, and why. */
export const ExtendReservation = forwardRef<SheetRef, ExtendProps>(function ExtendReservation(
  { reservation: r, onSaved, onCancel },
  ref,
) {
  const i = useI18n();
  const [until, setUntil] = useState(() => new Date());
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const today = localDay();
  const held = r?.expiresOn;

  // A week more, from its last day or from today once that has passed.
  useEffect(() => {
    if (!held) return;
    const now = localDay();
    setUntil(noon(dayAfter(held > now ? held : now, 7)));
    setReason('');
    setError(null);
  }, [r?.dealId, held]);

  async function save() {
    if (!r) return;
    const day = localDay(until);
    const problem = extendProblem(i, day, reason, today);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await api.deals.extend(r.dealId, { until: day, reason: reason.trim() });
      refreshLeads();
      onSaved(i.t('reserve.extended', { unit: r.unit, day: fmtDay(day, i.locale) }));
    } catch (e) {
      const code = refusal(e);
      setError(
        code && i.raw(`reserve.err.${code}`)
          ? i.t(`reserve.err.${code}`, { n: RESERVATION_MAX_DAYS })
          : errorText(e, i.t('common.error')),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      ref={ref}
      title={i.t('reserve.extendTitle', { unit: r?.unit ?? '' })}
      snapPoints={['70%']}
      footer={
        <>
          <Button kind="secondary" label={i.t('common.cancel')} onPress={onCancel} grow />
          <Button label={i.t('reserve.extend')} onPress={save} busy={busy} grow haptic />
        </>
      }
    >
      {error ? <Notice tone="error" text={error} onClose={() => setError(null)} /> : null}
      {held ? (
        <Text tone="muted">
          {i.t(held < today ? 'reserve.nowEnded' : 'reserve.now', { day: fmtDay(held, i.locale) })}
        </Text>
      ) : null}
      <DateTimeField
        key={r?.dealId}
        label={i.t('reserve.newDay')}
        value={until}
        onChange={setUntil}
        minimumDate={noon(dayAfter(today, 1))}
        dateOnly
      />
      <Field inSheet label={i.t('reserve.reason')} value={reason} onChangeText={setReason} maxLength={500} />
    </Sheet>
  );
});

const s = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
});
