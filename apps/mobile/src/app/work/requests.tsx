import { daysText, leaveDates, PAY_CHOICE_KINDS, PAY_CHOICES, type LeaveToDecide } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Entries, Entry, HrPage, LinkAction } from '@/features/hr/entry';
import { openFile, useHrSave } from '@/features/hr/use-hr';
import { useLeaveWaiting } from '@/features/hr/use-requests';
import { isolate } from '@/features/leads/lead-text';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { rolesOf, useMe } from '@/lib/me';
import { space } from '@/lib/theme';
import { Notice, SectionTitle } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Segmented } from '@/ui/choice';
import { Field } from '@/ui/field';
import { FormSheet } from '@/ui/form-sheet';
import { useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';

const choosesPay = (r: LeaveToDecide) => r.final && PAY_CHOICE_KINDS.includes(r.kind);

/** Requests for time off that wait for this person's answer, and who is off soon. */
export default function Requests() {
  const i = useI18n();
  const me = useMe().data;
  // A medical note is for HR and the CEO only.
  const readsPapers = rolesOf(me).some((r) => r === 'HR' || r === 'CEO');
  const q = useLeaveWaiting();
  const soon = useQuery({ queryKey: ['hr', 'leave-upcoming'], queryFn: () => api.hr.leaveUpcoming() }).data;
  const form = useSheet();
  const save = useHrSave();
  const refusal = useHrSave();
  const [refusing, setRefusing] = useState<LeaveToDecide | null>(null);
  const [note, setNote] = useState('');
  const [pay, setPay] = useState<Record<string, string>>({});
  const done = (r: LeaveToDecide, approve: boolean) =>
    approve && !r.final ? 'hr.time.passed' : 'hr.time.done';

  async function refuse() {
    if (!refusing) return;
    if (note.trim().length < 2) return refusal.setError(i.t('hr.err.LEAVE_REASON'));
    const ok = await refusal.run(
      () => api.hr.decideLeave(refusing.id, { approve: false, note: note.trim() }),
      done(refusing, false),
    );
    if (ok) form.close();
  }

  return (
    <>
      <HrPage q={q}>
        {(list) => (
          <>
            {save.error ? (
              <View style={s.pad}>
                <Notice tone="error" text={save.error} />
              </View>
            ) : null}
            <SectionTitle>{i.t('hr.time.waiting')}</SectionTitle>
            <Entries empty={i.t('hr.time.nothing')}>
              {list.map((r) => (
                <Entry
                  key={r.id}
                  title={isolate(r.name)}
                  lines={[
                    r.jobTitle && isolate(r.jobTitle),
                    [
                      i.t(`hr.time.kind.${r.kind}`),
                      leaveDates(i, r),
                      r.kind !== 'HOURS' && daysText(i, r.days),
                    ]
                      .filter(Boolean)
                      .join(' · '),
                    r.reason && isolate(r.reason),
                    r.preview.left !== null && i.t('hr.time.stays', { n: r.preview.left }),
                    r.final &&
                      r.status === 'MANAGER' &&
                      !!r.manager &&
                      r.manager.id !== me?.id &&
                      i.t('hr.time.firstManager', { name: isolate(r.manager.name) }),
                  ]}
                >
                  {r.preview.meetings || r.preview.interviews || r.preview.alsoOff.length ? (
                    <View style={s.full}>
                      {r.preview.meetings ? (
                        <Text variant="smallStrong" tone="clock">
                          {i.t('hr.time.theirMeetings', { n: r.preview.meetings })}
                        </Text>
                      ) : null}
                      {r.preview.interviews ? (
                        <Text variant="smallStrong" tone="clock">
                          {i.t('hr.time.theirInterviews', { n: r.preview.interviews })}
                        </Text>
                      ) : null}
                      {r.preview.alsoOff.length ? (
                        <Text variant="smallStrong" tone="clock">
                          {i.t('hr.time.alsoOff', { names: r.preview.alsoOff.map(isolate).join(i.sep) })}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                  {choosesPay(r) ? (
                    <View style={s.full}>
                      <Text variant="label">{i.t('hr.time.pay')}</Text>
                      <Segmented
                        label={i.t('hr.time.pay')}
                        value={pay[r.id] ?? '100'}
                        onChange={(v) => setPay((p) => ({ ...p, [r.id]: v }))}
                        options={PAY_CHOICES.map((n) => ({
                          key: String(n),
                          label: i.t('hr.time.payPart', { n }),
                        }))}
                      />
                    </View>
                  ) : null}
                  {r.paper && readsPapers ? (
                    <LinkAction
                      label={i.t('hr.time.openPaper')}
                      onPress={() => void openFile(i, () => api.hr.leavePaperUrl(r.id))}
                    />
                  ) : null}
                  <Button
                    grow
                    label={i.t('hr.time.approve')}
                    disabled={save.busy}
                    onPress={() =>
                      void save.run(
                        () =>
                          api.hr.decideLeave(r.id, {
                            approve: true,
                            ...(choosesPay(r) ? { pay: Number(pay[r.id] ?? 100) } : {}),
                          }),
                        done(r, true),
                      )
                    }
                  />
                  <Button
                    grow
                    kind="secondary"
                    label={i.t('hr.time.reject')}
                    disabled={save.busy}
                    onPress={() => {
                      setRefusing(r);
                      setNote('');
                      refusal.setError(null);
                      form.open();
                    }}
                  />
                </Entry>
              ))}
            </Entries>
            <SectionTitle>{i.t('hr.time.upcoming')}</SectionTitle>
            <Entries empty={i.t('hr.time.nobody')}>
              {soon?.map((r) => (
                <Entry
                  key={r.id}
                  title={isolate(r.name)}
                  lines={[`${i.t(`hr.time.kind.${r.kind}`)} · ${leaveDates(i, r)}`]}
                />
              ))}
            </Entries>
          </>
        )}
      </HrPage>
      <FormSheet
        ref={form.ref}
        title={i.t('hr.time.rejectTitle')}
        action={i.t('hr.time.reject')}
        danger
        busy={refusal.busy}
        error={refusal.error}
        onClose={form.close}
        onSave={() => void refuse()}
      >
        <Field inSheet label={i.t('hr.time.rejectWhy')} value={note} onChangeText={setNote} maxLength={300} />
      </FormSheet>
    </>
  );
}

const s = StyleSheet.create({
  full: { width: '100%', gap: space.xs },
  pad: { paddingHorizontal: space.lg, paddingTop: space.md },
});
