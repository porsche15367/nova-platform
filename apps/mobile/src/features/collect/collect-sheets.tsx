import {
  fmtEgp,
  fmtPercent,
  parseEgp,
  parsePercent,
  REMIND_MAX_MS,
  type ClientPayment,
  type CollectionDetail,
} from '@nova/shared';
import { forwardRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Notice } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';
import { Icon } from '@/ui/icon';
import { Sheet, useSheet, type SheetRef } from '@/ui/sheet';
import { Text } from '@/ui/text';
import { FileSourceSheet, uploadFile, type PickedFile } from '@/features/files/file-source';
import { DateTimeField } from '@/features/leads/date-time-field';
import { dayOf, tomorrowMorning } from './collect-text';
import { useCollectSave } from './use-collect';

interface Props {
  deal: CollectionDetail;
  onClose: () => void;
}

/** One small form over the deal: its fields, the refusal on top, and Cancel beside the save button. */
const FormSheet = forwardRef<
  SheetRef,
  {
    title: string;
    action: string;
    danger?: boolean;
    busy: boolean;
    /** Something is still on its way, such as a file being uploaded. */
    wait?: boolean;
    error: string | null;
    onClose: () => void;
    onSave: () => void;
    children: ReactNode;
  }
>(function FormSheet({ title, action, danger, busy, wait, error, onClose, onSave, children }, ref) {
  const i = useI18n();
  return (
    <Sheet
      ref={ref}
      title={title}
      footer={
        <>
          <Button kind="secondary" label={i.t('common.cancel')} onPress={onClose} grow />
          <Button
            kind={danger ? 'danger' : 'primary'}
            label={action}
            onPress={onSave}
            busy={busy}
            disabled={wait}
            grow
            haptic
          />
        </>
      }
    >
      {error ? <Notice tone="error" text={error} /> : null}
      {children}
    </Sheet>
  );
});

/** The client paid the developer: how much, when, and the receipt or statement that proves it. */
export const PaidSheet = forwardRef<SheetRef, Props>(function PaidSheet({ deal, onClose }, ref) {
  const i = useI18n();
  // Null until the accountant changes it, so it follows the installment that is due now.
  const [typed, setTyped] = useState<string | null>(null);
  const [picked, setPicked] = useState<Date | null>(null);
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<{ id: string; fileName: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const { busy, error, setError, save } = useCollectSave(deal.dealId, () => {
    setTyped(null);
    setPicked(null);
    setNote('');
    setProof(null);
    onClose();
  });
  const text = typed ?? (deal.next ? fmtEgp(deal.next.amount) : '');
  const paidOn = picked ?? new Date();

  async function upload(file: PickedFile) {
    setUploading(true);
    setError(null);
    try {
      setProof(await uploadFile(file));
    } catch (e) {
      setError(errorText(e, i.t('common.error')));
    } finally {
      setUploading(false);
    }
  }
  function submit() {
    const amount = parseEgp(text);
    if (!amount) return setError(i.t('collect.err.amount'));
    if (!proof) return setError(i.t('collect.err.needProof'));
    void save(
      () =>
        api.collections.addPayment(deal.dealId, {
          paidOn: dayOf(paidOn),
          amount,
          proofId: proof.id,
          note: note.trim() || null,
        }),
      'collect.recorded',
    );
  }
  return (
    <FormSheet
      ref={ref}
      title={i.t('collect.recordTitle')}
      action={i.t('collect.record')}
      busy={busy}
      wait={uploading}
      error={error}
      onClose={onClose}
      onSave={submit}
    >
      <Field
        inSheet
        label={`${i.t('collect.amount')} (${i.t('common.egp')})`}
        value={text}
        onChangeText={setTyped}
        keyboardType="decimal-pad"
      />
      <DateTimeField
        label={i.t('collect.paidOn')}
        value={paidOn}
        onChange={setPicked}
        maximumDate={new Date()}
        dateOnly
      />
      <ProofField proof={proof} busy={uploading} onPick={(f) => void upload(f)} onError={setError} />
      <Field inSheet label={i.t('collect.note')} value={note} onChangeText={setNote} maxLength={300} />
    </FormSheet>
  );
});

function ProofField({
  proof,
  busy,
  onPick,
  onError,
}: {
  proof: { fileName: string } | null;
  busy: boolean;
  onPick: (f: PickedFile) => void;
  onError: (msg: string) => void;
}) {
  const c = useColors();
  const i = useI18n();
  const source = useSheet();
  return (
    <View style={{ gap: 6 }}>
      <Text variant="label">{i.t('collect.proof')}</Text>
      <Pressable
        onPress={source.open}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={`${i.t('collect.proof')}: ${proof?.fileName ?? i.t('collect.choose')}`}
        accessibilityState={{ busy, disabled: busy }}
        style={[
          s.proof,
          proof
            ? { borderColor: c.positive, backgroundColor: c.positiveSoft }
            : { borderColor: c.lineStrong, borderStyle: 'dashed' },
        ]}
      >
        {busy ? (
          <ActivityIndicator color={c.action} />
        ) : (
          <Icon name={proof ? 'check' : 'upload'} size={20} color={proof ? c.positive : c.inkMuted} />
        )}
        <Text variant="smallStrong" tone={proof ? 'positive' : 'muted'} numberOfLines={1} style={{ flex: 1 }}>
          {proof?.fileName ?? i.t('collect.choose')}
        </Text>
      </Pressable>
      <FileSourceSheet
        ref={source.ref}
        title={i.t('collect.proof')}
        fileName="receipt.jpg"
        onPick={onPick}
        onError={onError}
      />
    </View>
  );
}

/** Not yet: when to ask again, and why it is delayed. */
export const RemindSheet = forwardRef<SheetRef, Props>(function RemindSheet({ deal, onClose }, ref) {
  const i = useI18n();
  const [picked, setPicked] = useState<Date | null>(null);
  const [why, setWhy] = useState('');
  const { busy, error, setError, save } = useCollectSave(deal.dealId, () => {
    setPicked(null);
    setWhy('');
    onClose();
  });
  const at = picked ?? tomorrowMorning();
  function submit() {
    const reason = why.trim();
    if (at.getTime() <= Date.now()) return setError(i.t('collect.err.REMIND_PAST'));
    if (reason.length < 3) return setError(i.t('collect.err.reason'));
    void save(
      () => api.collections.remind(deal.dealId, { at: at.toISOString(), reason }),
      'collect.reminded',
    );
  }
  return (
    <FormSheet
      ref={ref}
      title={i.t('collect.remindTitle')}
      action={i.t('collect.set')}
      busy={busy}
      error={error}
      onClose={onClose}
      onSave={submit}
    >
      <DateTimeField
        label={`${i.t('collect.date')}${i.sep}${i.t('collect.time')}`}
        value={at}
        onChange={setPicked}
        minimumDate={new Date()}
        maximumDate={new Date(Date.now() + REMIND_MAX_MS)}
      />
      <Field inSheet label={i.t('collect.why')} value={why} onChangeText={setWhy} maxLength={300} />
      <Text variant="small" tone="muted">
        {i.t('collect.dueStays')}
      </Text>
    </FormSheet>
  );
});

/** How much the client must pay before the deal stops asking. */
export const FollowSheet = forwardRef<SheetRef, Props>(function FollowSheet({ deal, onClose }, ref) {
  const i = useI18n();
  const [typed, setTyped] = useState<string | null>(null);
  const { busy, error, setError, save } = useCollectSave(deal.dealId, () => {
    setTyped(null);
    onClose();
  });
  const text = typed ?? fmtPercent(deal.followPercent);
  function submit() {
    const percent = parsePercent(text);
    if (!percent) return setError(i.t('collect.err.percent'));
    void save(() => api.collections.follow(deal.dealId, percent), 'collect.saved');
  }
  return (
    <FormSheet
      ref={ref}
      title={i.t('collect.follow')}
      action={i.t('common.save')}
      busy={busy}
      error={error}
      onClose={onClose}
      onSave={submit}
    >
      <Field
        inSheet
        label={`${i.t('collect.follow')} (%)`}
        hint={i.t('collect.followHint')}
        value={text}
        onChangeText={setTyped}
        keyboardType="decimal-pad"
      />
    </FormSheet>
  );
});

/** Takes back a payment recorded by mistake. It stays on the deal, crossed out, with the reason. */
export const RemoveSheet = forwardRef<SheetRef, Props & { payment: ClientPayment | null }>(
  function RemoveSheet({ deal, payment, onClose }, ref) {
    const i = useI18n();
    const [why, setWhy] = useState('');
    const { busy, error, setError, save } = useCollectSave(deal.dealId, () => {
      setWhy('');
      onClose();
    });
    function submit() {
      const reason = why.trim();
      if (!payment) return;
      if (reason.length < 3) return setError(i.t('collect.err.reason'));
      void save(() => api.collections.removePayment(payment.id, reason), 'collect.saved');
    }
    return (
      <FormSheet
        ref={ref}
        title={i.t('collect.removeTitle')}
        action={i.t('collect.remove')}
        danger
        busy={busy}
        error={error}
        onClose={onClose}
        onSave={submit}
      >
        {payment ? (
          <Text variant="bodyStrong" tabular>
            {`${fmtEgp(payment.amount)} ${i.t('common.egp')}`}
          </Text>
        ) : null}
        <Field inSheet label={i.t('collect.removeWhy')} value={why} onChangeText={setWhy} maxLength={300} />
      </FormSheet>
    );
  },
);

const s = StyleSheet.create({
  proof: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: 1,
    borderRadius: radius.control,
    paddingHorizontal: 12,
  },
});
