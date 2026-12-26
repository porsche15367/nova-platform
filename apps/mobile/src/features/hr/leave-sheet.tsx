import { cairoToday, daysText, LEAVE_KINDS, PAY_CHOICE_KINDS, type LeaveKind } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { forwardRef, useState } from 'react';
import { Platform } from 'react-native';
import { FileSourceSheet, type PickedFile } from '@/features/files/file-source';
import { clockOf, DateTimeField } from '@/features/leads/date-time-field';
import { api } from '@/lib/api';
import { dayOf } from '@/features/collect/collect-text';
import { useI18n } from '@/lib/i18n';
import { Notice } from '@/ui/bits';
import { Button } from '@/ui/button';
import { PickList } from '@/ui/choice';
import { Field } from '@/ui/field';
import { FormSheet } from '@/ui/form-sheet';
import { useSheet, type SheetRef } from '@/ui/sheet';
import { Text } from '@/ui/text';
import { useToast } from '@/ui/toast';
import { dayDate, timeDate } from './dates';
import { hrMessage, useHrSave } from './use-hr';

/** The web preview has no files on disk, so it sends what it read. */
export async function sendable(file: PickedFile): Promise<PickedFile> {
  if (Platform.OS !== 'web') return file;
  const blob = await (await fetch(file.uri)).blob();
  return new File([blob], file.name, { type: file.type }) as unknown as PickedFile;
}

/** Asking for time off: the kind, the days, and what it takes from the yearly days before it is sent. */
export const LeaveSheet = forwardRef<SheetRef, { onClose: () => void }>(function LeaveSheet(
  { onClose },
  ref,
) {
  const i = useI18n();
  const [kind, setKind] = useState<LeaveKind>('ANNUAL');
  const [from, setFrom] = useState(cairoToday);
  const [to, setTo] = useState(cairoToday);
  const [starts, setStarts] = useState('09:00');
  const [ends, setEnds] = useState('11:00');
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<PickedFile | null>(null);
  const source = useSheet();
  const save = useHrSave();
  const hours = kind === 'HOURS';
  const papers = PAY_CHOICE_KINDS.includes(kind);
  const preview = useQuery({
    queryKey: ['hr', 'leave-preview', kind, from, to],
    queryFn: () => api.hr.previewLeave({ kind, from, to }),
    enabled: !hours && to >= from,
  }).data;

  async function submit() {
    if (hours && ends <= starts) return save.setError(i.t('hr.err.LEAVE_DATES'));
    if (kind === 'OTHER' && reason.trim().length < 2) return save.setError(i.t('hr.err.LEAVE_REASON'));
    const sent = await save.run(async () => {
      const made = await api.hr.askLeave({
        kind,
        from,
        to: hours ? from : to,
        startsAt: hours ? starts : null,
        endsAt: hours ? ends : null,
        reason: reason.trim() || null,
      });
      useToast.getState().show(i.t('hr.time.sent'));
      // The request is in even when its paper fails; the paper can be added from the list.
      if (file && papers)
        await api.hr
          .addLeavePaper(made.id, await sendable(file), file.name)
          .catch((e) => useToast.getState().show(hrMessage(i, e), 'error'));
    });
    if (!sent) return;
    setReason('');
    setFile(null);
    onClose();
  }

  return (
    <FormSheet
      ref={ref}
      title={i.t('hr.time.ask')}
      action={i.t('hr.time.send')}
      busy={save.busy}
      error={save.error}
      onClose={onClose}
      onSave={() => void submit()}
    >
      <DateTimeField
        dateOnly
        label={i.t(hours ? 'hr.time.day' : 'hr.time.from')}
        value={dayDate(from)}
        onChange={(d) => {
          const day = dayOf(d);
          setFrom(day);
          if (to < day) setTo(day);
        }}
      />
      {hours ? (
        <>
          <DateTimeField
            timeOnly
            label={i.t('hr.time.start')}
            value={timeDate(starts)}
            onChange={(d) => setStarts(clockOf(d))}
          />
          <DateTimeField
            timeOnly
            label={i.t('hr.time.end')}
            value={timeDate(ends)}
            onChange={(d) => setEnds(clockOf(d))}
          />
        </>
      ) : (
        <DateTimeField
          dateOnly
          label={i.t('hr.time.to')}
          value={dayDate(to)}
          minimumDate={dayDate(from)}
          onChange={(d) => setTo(dayOf(d))}
        />
      )}
      {preview && !hours ? (
        <Text variant="smallStrong">
          {i.t('hr.time.takes', { days: daysText(i, preview.days) })}
          {preview.left !== null && preview.left >= 0 ? ` ${i.t('hr.time.leaves', { n: preview.left })}` : ''}
        </Text>
      ) : null}
      {preview?.meetings && !hours ? (
        <Notice tone="warn" text={i.t('hr.time.meetings', { n: preview.meetings })} />
      ) : null}
      {preview?.interviews && !hours ? (
        <Notice tone="warn" text={i.t('hr.time.interviews', { n: preview.interviews })} />
      ) : null}
      <PickList
        titled
        label={i.t('hr.time.which')}
        value={kind}
        onChange={setKind}
        options={LEAVE_KINDS.map((k) => ({ key: k, label: i.t(`hr.time.kind.${k}`) }))}
      />
      <Text variant="small" tone="muted">
        {i.t(`hr.time.hint.${kind}`)}
      </Text>
      <Field
        inSheet
        label={kind === 'OTHER' ? i.t('hr.time.reason') : `${i.t('hr.time.reason')} (${i.t('hr.optional')})`}
        value={reason}
        onChangeText={setReason}
        maxLength={300}
      />
      {papers ? (
        <Button
          kind="secondary"
          icon={file ? 'check' : 'upload'}
          label={file?.name ?? i.t('hr.time.paper')}
          onPress={source.open}
        />
      ) : null}
      <FileSourceSheet
        ref={source.ref}
        title={i.t('hr.time.paper')}
        fileName="paper.jpg"
        onPick={setFile}
        onError={save.setError}
      />
    </FormSheet>
  );
});
