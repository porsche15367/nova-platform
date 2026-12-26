import {
  attendanceNotes,
  attendanceTimes,
  cairoToday,
  FIX_DAYS,
  fmtClock,
  fmtDay,
  fmtMonth,
  fmtWeekday,
  type AttendanceDay,
  type AttendanceState,
  type HrTone,
} from '@nova/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { CheckInCard } from '@/features/hr/check-in';
import { timeDate } from '@/features/hr/dates';
import { Entries, Entry, HrPage, LinkAction } from '@/features/hr/entry';
import { useHrSave } from '@/features/hr/use-hr';
import { clockOf, DateTimeField } from '@/features/leads/date-time-field';
import { isolate } from '@/features/leads/lead-text';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { space, TAP } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Notice } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';
import { FormSheet } from '@/ui/form-sheet';
import { Icon } from '@/ui/icon';
import { useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';

const TONE: Partial<Record<AttendanceState, HrTone>> = { PRESENT: 'good', LATE: 'wait', ABSENT: 'bad' };

const shift = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

/** Check in and out, the days of a month, and asking HR to correct one. */
export default function Attendance() {
  const c = useColors();
  const i = useI18n();
  const today = cairoToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const q = useQuery({
    queryKey: ['hr', 'attendance', month],
    queryFn: () => api.hr.myAttendance(month),
    placeholderData: keepPreviousData,
  });
  const form = useSheet();
  const save = useHrSave();
  const cancel = useHrSave();
  const [day, setDay] = useState('');
  const [came, setCame] = useState('09:00');
  const [left, setLeft] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const oldest = new Date(Date.parse(`${today}T00:00:00Z`) - FIX_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const clock = (t: string | null) => (t ? fmtClock(t, i.locale) : i.t('hr.att.dash'));

  function fix(d: AttendanceDay) {
    setDay(d.day);
    setCame(d.checkIn ?? d.dueIn ?? '09:00');
    setLeft(d.checkOut ?? (d.day < today ? d.dueOut : null));
    setReason('');
    save.setError(null);
    form.open();
  }
  async function send() {
    if (reason.trim().length < 2) return save.setError(i.t('hr.err.LEAVE_REASON'));
    const ok = await save.run(
      () => api.hr.askFix({ day, checkIn: came, checkOut: left, reason: reason.trim() }),
      'hr.att.fixSent',
    );
    if (ok) form.close();
  }

  return (
    <>
      <HrPage q={q}>
        {(m) => (
          <>
            <CheckInCard />
            <View style={s.month}>
              <Pressable
                onPress={() => setMonth(shift(month, -1))}
                style={s.arrow}
                accessibilityRole="button"
                accessibilityLabel={fmtMonth(shift(month, -1), i.locale)}
              >
                <Icon name="chevron" rotate={90} size={22} color={c.action} />
              </Pressable>
              <Text variant="heading" align="center" style={{ flex: 1 }}>
                {fmtMonth(month, i.locale)}
              </Text>
              <Pressable
                onPress={() => setMonth(shift(month, 1))}
                disabled={month >= today.slice(0, 7)}
                style={[s.arrow, month >= today.slice(0, 7) && { opacity: 0.3 }]}
                accessibilityRole="button"
                accessibilityLabel={fmtMonth(shift(month, 1), i.locale)}
              >
                <Icon name="chevron" rotate={-90} size={22} color={c.action} />
              </Pressable>
            </View>
            {m.days.length ? (
              <Text variant="small" tone="muted" style={s.sums}>
                {i.t('hr.att.sums', {
                  present: m.sums.present,
                  absent: m.sums.absent,
                  leave: m.sums.leave,
                  late: m.sums.lateDays,
                  minutes: i.dur(m.sums.lateMinutes),
                })}
              </Text>
            ) : null}
            {cancel.error ? (
              <View style={s.sums}>
                <Notice tone="error" text={cancel.error} />
              </View>
            ) : null}
            <Entries empty={i.t(m.ready ? 'hr.att.noDays' : 'hr.att.notReady')}>
              {m.days.map((d) => {
                const asked = m.fixes.filter(
                  (f) => f.day === d.day && (f.status === 'PENDING' || f.status === 'REJECTED'),
                );
                const waiting = asked.find((f) => f.status === 'PENDING');
                return (
                  <Entry
                    key={d.day}
                    title={fmtWeekday(d.day, i.locale)}
                    badge={{ text: i.t(`hr.att.state.${d.state}`), tone: TONE[d.state] ?? 'plain' }}
                    lines={[
                      attendanceTimes(i, d),
                      ...attendanceNotes(i, d, d.day < today),
                      ...asked.map(
                        (f) =>
                          `${i.t('hr.att.asked', { from: clock(f.checkIn), to: clock(f.checkOut) })} · ${i.t(`hr.att.fixState.${f.status}`)}${f.note ? `: ${isolate(f.note)}` : ''}`,
                      ),
                    ]}
                    side={
                      waiting ? (
                        <LinkAction
                          label={i.t('hr.att.cancel')}
                          disabled={cancel.busy}
                          onPress={() => void cancel.run(() => api.hr.cancelFix(waiting.id))}
                        />
                      ) : d.day >= oldest && d.state !== 'FREE' ? (
                        <LinkAction label={i.t('hr.att.askFix')} onPress={() => fix(d)} />
                      ) : null
                    }
                  />
                );
              })}
            </Entries>
          </>
        )}
      </HrPage>
      <FormSheet
        ref={form.ref}
        title={day ? i.t('hr.att.fixTitle', { day: fmtDay(day, i.locale) }) : ''}
        action={i.t('hr.att.fixSend')}
        busy={save.busy}
        error={save.error}
        onClose={form.close}
        onSave={() => void send()}
      >
        <DateTimeField
          timeOnly
          label={i.t('hr.att.fixIn')}
          value={timeDate(came)}
          onChange={(d) => setCame(clockOf(d))}
        />
        {left === null ? (
          <Button
            kind="secondary"
            icon="clock"
            label={i.t('hr.att.fixOut')}
            onPress={() => setLeft(clockOf(new Date()))}
          />
        ) : (
          <DateTimeField
            timeOnly
            label={i.t('hr.att.fixOut')}
            value={timeDate(left)}
            onChange={(d) => setLeft(clockOf(d))}
          />
        )}
        <Field inSheet label={i.t('hr.att.fixWhy')} value={reason} onChangeText={setReason} maxLength={300} />
        <Text variant="small" tone="muted">
          {i.t('hr.att.fixHint')}
        </Text>
      </FormSheet>
    </>
  );
}

const s = StyleSheet.create({
  month: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, marginTop: space.md },
  arrow: { width: TAP, height: TAP, alignItems: 'center', justifyContent: 'center' },
  sums: { paddingHorizontal: space.lg, paddingBottom: space.md },
});
