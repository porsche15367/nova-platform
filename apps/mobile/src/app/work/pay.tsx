import {
  ADVANCE_MONTHS_MAX,
  advanceStatus,
  fmtDay,
  fmtEgp,
  fmtMonth,
  parseEgp,
  payLineCount,
  payLineNote,
  type Payslip,
} from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Entries, Entry, HrPage, LinkAction } from '@/features/hr/entry';
import { useHrSave } from '@/features/hr/use-hr';
import { isolate } from '@/features/leads/lead-text';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { ltr, Notice, Panel, SectionTitle } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';
import { FormSheet } from '@/ui/form-sheet';
import { useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';

/** The salary, payslips line by line, commission on its way, and advances. */
export default function Pay() {
  const i = useI18n();
  const q = useQuery({
    queryKey: ['hr', 'pay'],
    queryFn: async () => {
      const [me, pay] = await Promise.all([api.hr.me(), api.hr.myPay()]);
      return { now: me.salaryNow, next: me.salaryNext, pay };
    },
  });
  const form = useSheet();
  const save = useHrSave();
  const cancel = useHrSave();
  const [open, setOpen] = useState('');
  const [amount, setAmount] = useState('');
  const [months, setMonths] = useState('1');
  const [reason, setReason] = useState('');
  const month = (m: string) => fmtMonth(m, i.locale);
  const sum = parseEgp(amount);
  const over = Number(months);
  const monthsOk = Number.isInteger(over) && over >= 1 && over <= ADVANCE_MONTHS_MAX;

  async function ask() {
    if (!sum) return save.setError(i.t('hr.err.amount'));
    if (!monthsOk) return save.setError(`${i.t('hr.payroll.months')}: 1 – ${ADVANCE_MONTHS_MAX}`);
    if (reason.trim().length < 2) return save.setError(i.t('hr.err.LEAVE_REASON'));
    const ok = await save.run(
      () => api.hr.askAdvance({ amount: sum, months: over, reason: reason.trim() }),
      'hr.payroll.asked',
    );
    if (!ok) return;
    setAmount('');
    setReason('');
    form.close();
  }

  return (
    <>
      <HrPage q={q}>
        {({ now, next, pay }) => (
          <>
            <Panel style={s.salary}>
              <Text variant="label" tone="muted">
                {i.t('hr.salary')}
              </Text>
              {now ? (
                <>
                  <Text variant="title" tabular>
                    {`${ltr(fmtEgp(now.salary + now.allowances))} `}
                    <Text variant="small" tone="muted">
                      {i.t('hr.perMonth')}
                    </Text>
                  </Text>
                  <Text variant="small" tone="muted">
                    {`${i.t('hr.basic')} ${ltr(fmtEgp(now.salary))} · ${i.t('hr.allowances')} ${ltr(fmtEgp(now.allowances))}`}
                  </Text>
                </>
              ) : (
                <Text tone="muted">{i.t('hr.noSalary')}</Text>
              )}
              {next ? (
                <Text variant="small">
                  {i.t('hr.nextSalary', {
                    day: fmtDay(next.startsOn, i.locale),
                    total: fmtEgp(next.salary + next.allowances),
                  })}
                </Text>
              ) : null}
            </Panel>
            {pay.on ? (
              <>
                <SectionTitle>{i.t('hr.payroll.slips')}</SectionTitle>
                <Entries empty={i.t('hr.payroll.noSlips')}>
                  {pay.slips.map((p) => (
                    <Entry
                      key={p.id}
                      title={month(p.month)}
                      value={ltr(fmtEgp(p.net))}
                      lines={[
                        p.paidOn
                          ? i.t('hr.payroll.paidOn', { day: fmtDay(p.paidOn, i.locale) })
                          : i.t('hr.payroll.notPaid'),
                      ]}
                    >
                      {open === p.id ? <SlipLines slip={p} /> : null}
                      <LinkAction
                        label={i.t(open === p.id ? 'common.close' : 'hr.payroll.details')}
                        onPress={() => setOpen(open === p.id ? '' : (p.id ?? ''))}
                      />
                    </Entry>
                  ))}
                </Entries>
                {pay.commission.items.length ? (
                  <>
                    <SectionTitle>{i.t('hr.payroll.way')}</SectionTitle>
                    <Entries empty={i.t('hr.payroll.wayNone')}>
                      {pay.commission.items.map((x, n) => (
                        <Entry
                          key={n}
                          title={`${isolate(x.unit)} · ${isolate(x.clientName)}`}
                          value={ltr(fmtEgp(x.amount))}
                          lines={[
                            i.t(`hr.payroll.state.${x.state}`, { month: x.month ? month(x.month) : '' }),
                          ]}
                        />
                      ))}
                    </Entries>
                  </>
                ) : null}
                <SectionTitle>{i.t('hr.payroll.advances')}</SectionTitle>
                {cancel.error ? (
                  <View style={s.pad}>
                    <Notice tone="error" text={cancel.error} />
                  </View>
                ) : null}
                <Entries empty={i.t('hr.payroll.noAdvances')}>
                  {pay.advances.map((a) => (
                    <Entry
                      key={a.id}
                      title={ltr(fmtEgp(a.amount))}
                      badge={advanceStatus(i, a)}
                      lines={[
                        `${i.t('hr.payroll.over', { n: a.months })} · ${isolate(a.reason)}`,
                        !!a.left && i.t('hr.payroll.left', { amount: fmtEgp(a.left) }),
                        a.note && `${a.decidedBy ? `${isolate(a.decidedBy.name)}: ` : ''}${isolate(a.note)}`,
                      ]}
                    >
                      {a.status === 'ASKED' ? (
                        <LinkAction
                          label={i.t('hr.payroll.cancel')}
                          disabled={cancel.busy}
                          onPress={() =>
                            void cancel.run(() => api.hr.cancelAdvance(a.id), 'hr.payroll.cancelled')
                          }
                        />
                      ) : null}
                    </Entry>
                  ))}
                </Entries>
                {pay.advances.some((a) => a.status === 'ASKED') ? null : (
                  <Button
                    kind="secondary"
                    label={i.t('hr.payroll.askAdvance')}
                    onPress={form.open}
                    style={s.ask}
                  />
                )}
              </>
            ) : null}
          </>
        )}
      </HrPage>
      <FormSheet
        ref={form.ref}
        title={i.t('hr.payroll.askAdvance')}
        action={i.t('hr.payroll.askSend')}
        busy={save.busy}
        error={save.error}
        onClose={form.close}
        onSave={() => void ask()}
      >
        <Field
          inSheet
          label={i.t('hr.payroll.amount')}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
        />
        <Field
          inSheet
          label={i.t('hr.payroll.months')}
          value={months}
          onChangeText={setMonths}
          keyboardType="number-pad"
          hint={
            sum && monthsOk
              ? i.t('hr.payroll.perMonth', { amount: fmtEgp(Math.ceil(sum / over)) })
              : undefined
          }
        />
        <Field
          inSheet
          label={i.t('hr.payroll.reason')}
          value={reason}
          onChangeText={setReason}
          maxLength={300}
        />
        <Text variant="small" tone="muted">
          {i.t('hr.payroll.law10')}
        </Text>
      </FormSheet>
    </>
  );
}

/** What a payslip adds up from, line by line. */
function SlipLines({ slip }: { slip: Payslip }) {
  const i = useI18n();
  return (
    <View style={s.lines}>
      {slip.lines.map((l, n) => {
        const about = [payLineCount(i, l), payLineNote(i, l) && isolate(payLineNote(i, l))]
          .filter(Boolean)
          .join(' · ');
        return (
          <View key={n} style={s.line}>
            <View style={{ flex: 1 }}>
              <Text>{i.t(`hr.payroll.line.${l.kind}`)}</Text>
              {about ? (
                <Text variant="small" tone="muted">
                  {about}
                </Text>
              ) : null}
            </View>
            <Text tabular tone={l.amount < 0 ? 'urgent' : 'ink'}>
              {ltr(fmtEgp(l.amount))}
            </Text>
          </View>
        );
      })}
      <View style={s.line}>
        <Text variant="bodyStrong" style={{ flex: 1 }}>
          {i.t('hr.payroll.net')}
        </Text>
        <Text variant="bodyStrong" tabular>
          {ltr(fmtEgp(slip.net))}
        </Text>
      </View>
      <Text variant="small" tone="muted">
        {slip.method === 'BANK'
          ? i.t('hr.payroll.byBank', {
              account: isolate(`${slip.bankName ?? ''} ${slip.bankAccount ?? ''}`.trim()),
            })
          : i.t('hr.payroll.byCash')}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  salary: { margin: space.lg, marginBottom: 0, padding: space.lg, gap: 2 },
  pad: { paddingHorizontal: space.lg, paddingBottom: space.md },
  ask: { marginHorizontal: space.lg, marginTop: space.md },
  lines: { width: '100%', gap: space.sm },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
});
