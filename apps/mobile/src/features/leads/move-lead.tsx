import { ApiError } from '@nova/api-client';
import { fmtDay, RECYCLABLE_STATUSES, type AssignableTarget, type LeadSummary } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { forwardRef, useMemo, useState } from 'react';
import { View } from 'react-native';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { refreshLeads } from '@/lib/query';
import { space } from '@/lib/theme';
import { Notice } from '@/ui/bits';
import { Button } from '@/ui/button';
import { ChipRow, PickList } from '@/ui/choice';
import { Field } from '@/ui/field';
import { Sheet, type SheetRef } from '@/ui/sheet';
import { Text } from '@/ui/text';

const REASONS = ['noAction', 'absent', 'clientAsked', 'rebalance'] as const;
const RECYCLE_REASONS = ['fresh', 'ready', 'number'] as const;

interface Props {
  lead: LeadSummary;
  onDone: (msg: string) => void;
  onCancel: () => void;
}

/**
 * Move a lead to someone else, or recycle a Not interested / Not reachable one to a salesman as New: the web's
 * Move dialog as a sheet. A move needs a reason; the server refuses it if the lead moved meanwhile.
 */
export const MoveLead = forwardRef<SheetRef, Props>(function MoveLead({ lead, onDone, onCancel }, ref) {
  const i = useI18n();
  const recycle = RECYCLABLE_STATUSES.includes(lead.status);
  const mode = recycle ? 'recycle' : 'move';
  const targets = useQuery({ queryKey: ['targets', lead.id], queryFn: () => api.leads.targets(lead.id) });
  const rules = useQuery({
    queryKey: ['rules'],
    queryFn: () => api.settings.rules(),
    staleTime: 10 * 60_000,
  });
  const [to, setTo] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = useMemo<AssignableTarget[]>(
    () => (targets.data ?? []).filter((x) => x.id !== lead.holder?.id && (!recycle || x.role === 'SALESMAN')),
    [targets.data, lead.holder?.id, recycle],
  );
  const target = list.find((x) => x.id === to) ?? null;
  const ready = !!target && (recycle || reason.trim().length > 0);
  const reasonKeys = recycle
    ? RECYCLE_REASONS.map((r) => `moveDlg.recycleReasons.${r}`)
    : REASONS.map((r) => `moveDlg.reasons.${r}`);

  const what = (() => {
    if (!target) return null;
    const first = target.name.split(' ')[0]!;
    const mins = rules.data?.clockMinutes;
    const gets =
      target.role === 'SALESMAN' && mins
        ? i.t('moveDlg.what.getsClock', { name: first, n: mins })
        : i.t('moveDlg.what.gets', { name: first });
    const holder = lead.holder?.name;
    return holder ? `${gets} ${i.t('moveDlg.what.told', { name: holder.split(' ')[0]! })}` : gets;
  })();

  const pick = (key: string) => {
    const chip = i.t(key);
    const cur = reason.trim();
    if (!cur.includes(chip)) setReason(cur ? `${cur}${i.locale === 'ar' ? '، ' : ', '}${chip}` : chip);
  };

  async function save() {
    if (!target || !ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = reason.trim() || undefined;
      const seen = lead.holder?.id ?? null;
      if (recycle) await api.leads.recycle(lead.id, target.id, r, seen);
      else await api.leads.assign(lead.id, target.id, r, seen);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      refreshLeads();
      setTo(null);
      setReason('');
      onDone(i.t('moveDlg.done.move', { name: target.name }));
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      const code =
        e instanceof ApiError && e.status === 409 ? (e.body as { code?: string } | null)?.code : undefined;
      const holder =
        (e instanceof ApiError ? (e.body as { holder?: string | null } | null)?.holder : null) ?? null;
      setError(
        e instanceof ApiError && e.status === 404
          ? i.t('moveDlg.gone')
          : code === 'HOLDER_CHANGED'
            ? holder
              ? i.t('moveDlg.movedTo', { name: holder })
              : i.t('moveDlg.gone')
            : code === 'USE_RECYCLE'
              ? i.t('moveDlg.useRecycle', { status: i.t(`actions.${lead.status}`) })
              : errorText(e, i.t('common.error')),
      );
      // Choose again from the real state.
      if (code === 'HOLDER_CHANGED') setTo(null);
      refreshLeads();
      void targets.refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      ref={ref}
      title={`${i.t(`moveDlg.title.${mode}`)} · ${lead.client.name}`}
      snapPoints={['92%']}
      stack="push"
      footer={
        <>
          <Button kind="secondary" label={i.t('common.cancel')} onPress={onCancel} grow />
          <Button
            kind="move"
            label={i.t(`moveDlg.go.${mode}`)}
            onPress={save}
            busy={busy}
            disabled={!ready}
            grow
            haptic
          />
        </>
      }
    >
      {error ? <Notice tone="error" text={error} onClose={() => setError(null)} /> : null}
      {targets.isLoading ? (
        <Text tone="muted">{i.t('common.loading')}</Text>
      ) : targets.error ? (
        <Notice tone="error" text={errorText(targets.error, i.t('common.error'))} />
      ) : list.length ? (
        <PickList
          label={recycle ? i.t('moveDlg.recycleTo') : i.t('history.moveTo')}
          value={to}
          onChange={setTo}
          options={list.map((x) => ({
            key: x.id,
            label: [x.name, x.teamName, i.t('moveDlg.open', { n: x.openFresh }), x.awayUntil && i.t('hr.time.away', { day: fmtDay(x.awayUntil, i.locale) })].filter(Boolean).join(' · '),
          }))}
        />
      ) : (
        <Text tone="muted">{i.t('moveDlg.nobody')}</Text>
      )}
      <View style={{ gap: space.sm }}>
        <ChipRow
          label={i.t('common.reason')}
          value={'' as string}
          onChange={pick}
          options={reasonKeys.map((k) => ({ key: k, label: i.t(k) }))}
        />
        <Field
          inSheet
          label={recycle ? `${i.t('common.reason')} (${i.t('moveDlg.optional')})` : i.t('common.reason')}
          value={reason}
          onChangeText={setReason}
          multiline
        />
      </View>
      {what ? <Text tone="muted">{what}</Text> : null}
    </Sheet>
  );
});
