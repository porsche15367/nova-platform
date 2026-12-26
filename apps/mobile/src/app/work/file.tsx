import { cairoToday, fmtDay, type EmployeeFile, type EmployeeMoves } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { dayOf } from '@/features/collect/collect-text';
import { dayDate } from '@/features/hr/dates';
import { Entries, Entry, HrPage, ToneBadge } from '@/features/hr/entry';
import { openFile, useHrSave } from '@/features/hr/use-hr';
import { DateTimeField } from '@/features/leads/date-time-field';
import { isolate } from '@/features/leads/lead-text';
import { api } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { InfoList, ltr, Notice, Panel, SectionTitle } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';
import { FormSheet } from '@/ui/form-sheet';
import { useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';

/** What the company knows about this person: details, papers, and resigning. */
export default function OwnFile() {
  const i = useI18n();
  const q = useQuery({ queryKey: ['hr', 'me'], queryFn: () => api.hr.me() });
  const moves = useQuery({ queryKey: ['hr', 'moves'], queryFn: () => api.hr.myMoves() }).data;
  const today = cairoToday();
  const day = (d: string | null) => (d ? fmtDay(d, i.locale) : '—');
  return (
    <HrPage q={q}>
      {(e) => (
        <>
          <Text variant="small" tone="muted" style={s.top}>
            {i.t('hr.mine.subtitle')}
          </Text>
          <View style={s.pad}>
            <InfoList
              rows={[
                [i.t('hr.f.name'), isolate(e.name)],
                [i.t('hr.f.jobTitle'), e.jobTitle ? isolate(e.jobTitle) : '—'],
                [i.t('hr.f.startDate'), day(e.startDate)],
                [
                  i.t('hr.f.contractKind'),
                  e.contractKind
                    ? `${i.t(`hr.contract.${e.contractKind}`)}${e.contractEnd ? ` · ${i.t('hr.f.contractEnd')} ${day(e.contractEnd)}` : ''}`
                    : '—',
                ],
                [i.t('hr.f.idNumber'), e.idNumber ? ltr(e.idNumber) : '—'],
                [i.t('hr.f.insuranceNumber'), e.insuranceNumber ? ltr(e.insuranceNumber) : '—'],
                [i.t('hr.f.bankAccount'), e.bankAccount ? ltr(e.bankAccount) : '—'],
              ]}
            />
          </View>
          <SectionTitle>{i.t('hr.mine.keep')}</SectionTitle>
          <KeepUp key={e.id} e={e} />
          <SectionTitle>{i.t('hr.mine.papers')}</SectionTitle>
          <Entries empty={i.t('hr.noPapers')}>
            {e.documents.map((d) => {
              const over = !!d.expiresOn && d.expiresOn < today;
              return (
                <Entry
                  key={d.id}
                  title={i.t(`hr.paper.${d.kind}`)}
                  badge={over ? { text: i.t('hr.expired', { day: day(d.expiresOn) }), tone: 'bad' } : null}
                  lines={[
                    isolate(d.fileName),
                    !!d.expiresOn && !over && i.t('hr.expiresOn', { day: day(d.expiresOn) }),
                  ]}
                >
                  <Button
                    kind="secondary"
                    label={i.t('hr.open')}
                    onPress={() => void openFile(i, () => api.hr.myPaperUrl(d.id))}
                  />
                </Entry>
              );
            })}
          </Entries>
          {moves ? (
            <>
              <SectionTitle>{i.t('hr.moves.resign')}</SectionTitle>
              <Resign m={moves} />
            </>
          ) : null}
        </>
      )}
    </HrPage>
  );
}

/** What people change themselves: where they live and whom to call. */
function KeepUp({ e }: { e: EmployeeFile }) {
  const i = useI18n();
  const save = useHrSave();
  const [address, setAddress] = useState(e.address ?? '');
  const [emergencyName, setName] = useState(e.emergencyName ?? '');
  const [emergencyPhone, setPhone] = useState(e.emergencyPhone ?? '');
  return (
    <Panel style={s.panel}>
      <Field label={i.t('hr.f.address')} value={address} onChangeText={setAddress} maxLength={300} />
      <Field label={i.t('hr.f.emergencyName')} value={emergencyName} onChangeText={setName} maxLength={120} />
      <Field
        label={i.t('hr.f.emergencyPhone')}
        value={emergencyPhone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        maxLength={40}
      />
      {save.error ? <Notice tone="error" text={save.error} /> : null}
      <Button
        kind="secondary"
        label={i.t('common.save')}
        busy={save.busy}
        onPress={() =>
          void save.run(() => api.hr.updateMe({ address, emergencyName, emergencyPhone }), 'hr.saved')
        }
      />
    </Panel>
  );
}

/** Resigning, following the answer, and taking it back while the law allows. */
function Resign({ m }: { m: EmployeeMoves }) {
  const i = useI18n();
  const form = useSheet();
  const save = useHrSave();
  const [picked, setPicked] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const l = m.leaving;
  const day = (d: string) => fmtDay(d, i.locale);
  const last = picked ?? m.noticeUntil;
  const going = l?.status === 'ASKED' || l?.status === 'ACCEPTED';

  async function send() {
    if (reason.trim().length < 2) return save.setError(i.t('hr.err.LEAVE_REASON'));
    const sure = await confirm({
      title: i.t('hr.moves.resignTitle'),
      body: i.t('hr.moves.resignBody'),
      confirm: i.t('hr.moves.resignSend'),
      cancel: i.t('common.cancel'),
      destructive: true,
    });
    if (!sure) return;
    if (await save.run(() => api.hr.resign({ lastDay: last, reason: reason.trim() }), 'hr.moves.resigned')) {
      setReason('');
      form.close();
    }
  }

  return (
    <Panel style={s.panel}>
      {l ? (
        <ToneBadge
          text={i.t(`hr.moves.status.${l.status}`)}
          tone={l.status === 'ASKED' ? 'wait' : l.status === 'REFUSED' ? 'bad' : 'plain'}
        />
      ) : null}
      {l && going ? (
        <>
          <Text variant="bodyStrong">{i.t('hr.moves.youLeave', { day: day(l.lastDay) })}</Text>
          <Text variant="small" tone="muted">
            {l.reason}
          </Text>
          {l.kind === 'RESIGNATION' ? <Text variant="small">{i.t('hr.moves.resignPaper')}</Text> : null}
          {l.withdrawUntil ? (
            <>
              <Text variant="small" tone="muted">
                {i.t('hr.moves.until', { day: day(l.withdrawUntil) })}
              </Text>
              {save.error ? <Notice tone="error" text={save.error} /> : null}
              <Button
                kind="secondary"
                label={i.t('hr.moves.takeBack')}
                busy={save.busy}
                onPress={() => void save.run(() => api.hr.withdrawResignation(), 'hr.moves.takenBack')}
              />
            </>
          ) : null}
        </>
      ) : (
        <>
          {l?.status === 'REFUSED' && l.note ? (
            <Text variant="small" tone="muted">
              {l.note}
            </Text>
          ) : null}
          <Button kind="ghost" label={i.t('hr.moves.resignStart')} onPress={form.open} />
        </>
      )}
      <FormSheet
        ref={form.ref}
        title={i.t('hr.moves.resign')}
        action={i.t('hr.moves.send')}
        danger
        busy={save.busy}
        error={save.error}
        onClose={form.close}
        onSave={() => void send()}
      >
        <Text variant="small" tone="muted">
          {i.t(m.noticeUntil > cairoToday() ? 'hr.moves.resignHint' : 'hr.moves.resignFixed', {
            day: day(m.noticeUntil),
          })}
        </Text>
        <DateTimeField
          dateOnly
          label={i.t('hr.moves.day')}
          value={dayDate(last)}
          minimumDate={dayDate(cairoToday())}
          onChange={(d) => setPicked(dayOf(d))}
        />
        <Field
          inSheet
          label={i.t('hr.moves.reason')}
          value={reason}
          onChangeText={setReason}
          maxLength={300}
        />
        <Text variant="small">{i.t('hr.moves.resignPaper')}</Text>
      </FormSheet>
    </Panel>
  );
}

const s = StyleSheet.create({
  top: { paddingHorizontal: space.lg, paddingVertical: space.md },
  pad: { paddingHorizontal: space.lg },
  panel: { marginHorizontal: space.lg, padding: space.lg, gap: space.md },
});
