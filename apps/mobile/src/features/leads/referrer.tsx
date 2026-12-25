import {
  REFERRER_KINDS,
  type PersonRef,
  type Referrer,
  type ReferrerInput,
  type ReferrerKind,
} from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { forwardRef, useEffect, useState } from 'react';
import { api, errorText, refusal } from '@/lib/api';
import { useI18n, type I18n } from '@/lib/i18n';
import { refreshLeads } from '@/lib/query';
import { useDebounced } from '@/lib/use-debounced';
import { Notice, StateView } from '@/ui/bits';
import { Button } from '@/ui/button';
import { PickList } from '@/ui/choice';
import { Field } from '@/ui/field';
import { Sheet, type SheetRef } from '@/ui/sheet';
import { Text } from '@/ui/text';

/** What has been filled in so far. NONE means nobody is recorded. */
export interface ReferrerDraft {
  kind: ReferrerKind | 'NONE';
  phone: string;
  name: string;
  employee: PersonRef | null;
}

export const referrerDraft = (r: Referrer | null | undefined): ReferrerDraft => ({
  kind: r?.kind ?? 'NONE',
  phone: r?.phone ?? '',
  name: r?.kind === 'OTHER' ? r.name : '',
  employee: r?.kind === 'EMPLOYEE' && r.id ? { id: r.id, name: r.name } : null,
});

/** The words for what is missing, or null when it can be sent. Same rules as the web. */
export function referrerProblem(i: I18n, d: ReferrerDraft): string | null {
  if (d.kind === 'CLIENT' && d.phone.replace(/\D/g, '').length < 8) return i.t('refer.err.phone');
  if (d.kind === 'EMPLOYEE' && !d.employee) return i.t('refer.err.employee');
  if (d.kind === 'OTHER' && d.name.trim().length < 2) return i.t('refer.err.name');
  return null;
}

export function referrerInput(d: ReferrerDraft): ReferrerInput | null {
  if (d.kind === 'CLIENT') return { kind: 'CLIENT', phone: d.phone.trim() };
  if (d.kind === 'EMPLOYEE' && d.employee) return { kind: 'EMPLOYEE', userId: d.employee.id };
  if (d.kind === 'OTHER') return { kind: 'OTHER', name: d.name.trim() };
  return null;
}

interface Props {
  leadId: string;
  referrer: Referrer | null | undefined;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

/** Who referred the client: one of our clients by phone, an employee from the list, or anyone else by name. */
export const EditReferrer = forwardRef<SheetRef, Props>(function EditReferrer(
  { leadId, referrer, onSaved, onCancel },
  ref,
) {
  const i = useI18n();
  const [d, setDraft] = useState(() => referrerDraft(referrer));
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ReferrerDraft>) => setDraft((was) => ({ ...was, ...patch }));
  useEffect(() => setDraft(referrerDraft(referrer)), [referrer]);

  const phone = d.kind === 'CLIENT' ? d.phone.replace(/\D/g, '') : '';
  const phoneQ = useDebounced(phone, 300);
  const check = useQuery({
    queryKey: ['check-phone', phoneQ],
    queryFn: async () => (await api.leads.checkPhone(phoneQ)).client?.name ?? null,
    enabled: phoneQ.length >= 8,
  });
  // Only the answer for the number as it stands now.
  const found = phone === phoneQ && phone.length >= 8 ? check.data : undefined;

  const staffQ = useDebounced(q.trim(), 300);
  const staff = useQuery({
    queryKey: ['referrers', staffQ],
    queryFn: () => api.leads.referrers(staffQ || undefined),
    enabled: d.kind === 'EMPLOYEE',
  });
  const list = staff.data ?? [];
  const people = d.employee && !list.some((p) => p.id === d.employee!.id) ? [d.employee, ...list] : list;

  async function save() {
    const problem = referrerProblem(i, d);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const next = referrerInput(d);
      await api.leads.setReferrer(leadId, next);
      refreshLeads();
      onSaved(i.t(next ? 'refer.saved' : 'refer.removed'));
    } catch (e) {
      const code = refusal(e);
      setError((code && i.raw<string>(`refer.err.${code}`)) || errorText(e, i.t('common.error')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      ref={ref}
      title={i.t('refer.changeTitle')}
      snapPoints={['85%']}
      onDismiss={() => {
        setDraft(referrerDraft(referrer));
        setQ('');
        setError(null);
      }}
      footer={
        <>
          <Button kind="secondary" label={i.t('common.cancel')} onPress={onCancel} grow />
          <Button label={i.t('common.save')} onPress={save} busy={busy} grow haptic />
        </>
      }
    >
      {error ? <Notice tone="error" text={error} onClose={() => setError(null)} /> : null}
      <PickList
        label={i.t('refer.changeTitle')}
        value={d.kind}
        onChange={(kind) => set({ kind })}
        options={[
          { key: 'NONE' as const, label: i.t('refer.none') },
          ...REFERRER_KINDS.map((k) => ({ key: k, label: i.t(`refer.kinds.${k}`) })),
        ]}
      />
      {d.kind === 'CLIENT' ? (
        <Field
          inSheet
          label={i.t('refer.phone')}
          value={d.phone}
          onChangeText={(v) => set({ phone: v })}
          keyboardType="phone-pad"
          maxLength={30}
          hint={found ? i.t('refer.found', { name: found }) : undefined}
          error={found === null ? i.t('refer.notFound') : null}
        />
      ) : null}
      {d.kind === 'EMPLOYEE' ? (
        <>
          <Field
            inSheet
            label={i.t('refer.employee')}
            placeholder={i.t('refer.searchStaff')}
            value={q}
            onChangeText={setQ}
          />
          {staff.isLoading ? (
            <StateView loading />
          ) : staff.error ? (
            <Text tone="urgent">{errorText(staff.error, i.t('common.error'))}</Text>
          ) : !list.length ? (
            <Text tone="muted">{i.t('refer.noStaff')}</Text>
          ) : null}
          {people.length ? (
            <PickList
              label={i.t('refer.employee')}
              value={d.employee?.id ?? null}
              onChange={(id) => set({ employee: people.find((p) => p.id === id) ?? null })}
              options={people.map((p) => ({ key: p.id, label: p.name }))}
            />
          ) : null}
        </>
      ) : null}
      {d.kind === 'OTHER' ? (
        <Field
          inSheet
          label={i.t('refer.name')}
          value={d.name}
          onChangeText={(v) => set({ name: v })}
          maxLength={120}
        />
      ) : null}
      <Text variant="small" tone="muted">
        {i.t('refer.note')}
      </Text>
    </Sheet>
  );
});
