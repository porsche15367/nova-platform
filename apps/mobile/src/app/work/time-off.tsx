import {
  cairoToday,
  canAddLeavePaper,
  canTakeBackLeave,
  daysText,
  fmtDay,
  leaveDates,
  leaveStatus,
  type LeaveItem,
} from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FileSourceSheet, type PickedFile } from '@/features/files/file-source';
import { Entries, Entry, HrPage, LinkAction } from '@/features/hr/entry';
import { LeaveSheet, sendable } from '@/features/hr/leave-sheet';
import { openFile, useHrSave } from '@/features/hr/use-hr';
import { isolate } from '@/features/leads/lead-text';
import { api } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { Notice, Panel, SectionTitle } from '@/ui/bits';
import { Button } from '@/ui/button';
import { useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';

/** Days left this year, every request and its answer, and asking for more. */
export default function TimeOff() {
  const i = useI18n();
  const q = useQuery({ queryKey: ['hr', 'leave'], queryFn: () => api.hr.myLeave() });
  const form = useSheet();
  const source = useSheet();
  const save = useHrSave();
  const [paperFor, setPaperFor] = useState<string | null>(null);
  const today = cairoToday();

  async function takeBack(r: LeaveItem) {
    const ok = await confirm({
      title: i.t('hr.time.cancelTitle'),
      body: `${i.t(`hr.time.kind.${r.kind}`)}${i.sep}${leaveDates(i, r)}`,
      confirm: i.t('hr.time.cancel'),
      cancel: i.t('common.close'),
    });
    if (ok) await save.run(() => api.hr.cancelLeave(r.id), 'hr.time.cancelled');
  }
  function addPaper(file: PickedFile) {
    if (paperFor)
      void save.run(
        async () => api.hr.addLeavePaper(paperFor, await sendable(file), file.name),
        'hr.time.paperSaved',
      );
  }

  return (
    <>
      <HrPage q={q}>
        {({ balance: b, items }) => {
          const later = !!b.annualFrom && b.annualFrom > today;
          return (
            <>
              <Panel style={s.balance}>
                {b.year ? (
                  <>
                    <View style={s.left}>
                      <Text variant="title" tabular>
                        {String(b.left)}
                      </Text>
                      <Text>{i.t('hr.time.left')}</Text>
                    </View>
                    <Text variant="small" tone="muted">
                      {i.t('hr.time.ofYear', { days: b.year.days, used: b.used })}
                      {b.waiting ? ` · ${i.t('hr.time.pending', { n: b.waiting })}` : ''}
                    </Text>
                    <Text variant="small" tone="muted">
                      {i.t('hr.time.casual', { n: b.casualLeft })}
                    </Text>
                    <Text variant="small" tone="muted">
                      {i.t(later ? 'hr.time.notBefore' : 'hr.time.until', {
                        day: fmtDay(later && b.annualFrom ? b.annualFrom : b.year.to, i.locale),
                      })}
                    </Text>
                  </>
                ) : (
                  <Text tone="muted">{i.t('hr.time.noStart')}</Text>
                )}
                <Button label={i.t('hr.time.ask')} onPress={form.open} style={{ marginTop: space.sm }} />
              </Panel>
              {save.error ? (
                <View style={s.pad}>
                  <Notice tone="error" text={save.error} />
                </View>
              ) : null}
              <SectionTitle>{i.t('mobile.myRequests')}</SectionTitle>
              <Entries empty={i.t('hr.time.none')}>
                {items.map((r) => (
                  <Entry
                    key={r.id}
                    title={i.t(`hr.time.kind.${r.kind}`)}
                    badge={leaveStatus(i, r)}
                    lines={[
                      [
                        leaveDates(i, r),
                        r.kind !== 'HOURS' && daysText(i, r.days),
                        r.pay < 100 &&
                          r.status === 'APPROVED' &&
                          `${i.t('hr.time.pay')} ${i.t('hr.time.payPart', { n: r.pay })}`,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                      r.reason && isolate(r.reason),
                      r.note && `${r.decidedBy ? `${isolate(r.decidedBy.name)}: ` : ''}${isolate(r.note)}`,
                    ]}
                  >
                    {r.paper ? (
                      <Button
                        kind="secondary"
                        label={i.t('hr.time.openPaper')}
                        onPress={() => void openFile(i, () => api.hr.myLeavePaperUrl(r.id))}
                      />
                    ) : null}
                    {canAddLeavePaper(r) ? (
                      <Button
                        kind="secondary"
                        icon="upload"
                        label={i.t('hr.time.addPaper')}
                        disabled={save.busy}
                        onPress={() => {
                          setPaperFor(r.id);
                          source.open();
                        }}
                      />
                    ) : null}
                    {canTakeBackLeave(r, today) ? (
                      <LinkAction
                        label={i.t('hr.time.cancel')}
                        disabled={save.busy}
                        onPress={() => void takeBack(r)}
                      />
                    ) : null}
                  </Entry>
                ))}
              </Entries>
            </>
          );
        }}
      </HrPage>
      <LeaveSheet ref={form.ref} onClose={form.close} />
      <FileSourceSheet
        ref={source.ref}
        title={i.t('hr.time.paper')}
        fileName="paper.jpg"
        onPick={addPaper}
        onError={save.setError}
      />
    </>
  );
}

const s = StyleSheet.create({
  balance: { margin: space.lg, marginBottom: 0, padding: space.lg, gap: 2 },
  left: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
  pad: { paddingHorizontal: space.lg, paddingTop: space.md },
});
