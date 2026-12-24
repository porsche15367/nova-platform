import {
  DEAL_ACTIONS,
  LEAD_ACTIONS,
  planSummary,
  type LeadAction,
  type LeadSummary,
  type PropertyItem,
} from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { forwardRef, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { api, errorText } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { useI18n } from '@/lib/i18n';
import { refreshLeads } from '@/lib/query';
import { radius, space, TAP } from '@/lib/theme';
import { useDebounced } from '@/lib/use-debounced';
import { useColors } from '@/lib/use-theme';
import { Notice, StateView } from '@/ui/bits';
import { Button } from '@/ui/button';
import { PickList } from '@/ui/choice';
import { Field } from '@/ui/field';
import { Sheet, type SheetRef } from '@/ui/sheet';
import { Text } from '@/ui/text';
import { ContractPages, emptyPages, type Page } from './contract-pages';
import { DateTimeField } from './date-time-field';
import { digits, grouped, missingReason, planChoice, type PlanPick } from './outcome-rules';

interface Props {
  lead: LeadSummary;
  /** Called with the success message after the server saved it. */
  onSaved: (message: string) => void;
  onCancel: () => void;
}

/**
 * Record outcome, as a bottom sheet over the lead. The same rules as the web form: Call back needs a date and
 * time; Reservation and Done deal need a unit from Inventory, the value and the first 5 contract pages, and go
 * to Finance. Save stays pinned at the bottom with Cancel beside it.
 */
export const RecordOutcome = forwardRef<SheetRef, Props>(function RecordOutcome(
  { lead, onSaved, onCancel },
  ref,
) {
  const i = useI18n();
  const [action, setAction] = useState<LeadAction | null>(null);
  const [note, setNote] = useState('');
  const [at, setAt] = useState<Date | null>(null);
  const [unit, setUnit] = useState<PropertyItem | null>(null);
  const [value, setValue] = useState('');
  const [pages, setPages] = useState<Page[]>(emptyPages);
  const [planKey, setPlanKey] = useState<string | null>(null);
  const [planNote, setPlanNote] = useState('');
  const [contractDate, setContractDate] = useState(() => new Date());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDeal = !!action && DEAL_ACTIONS.includes(action);

  const choices = useQuery({
    queryKey: ['plan-choices', lead.id, unit?.id],
    queryFn: () => api.plans.choices(unit!.id, lead.id),
    enabled: isDeal && !!unit,
  });
  const offered = choices.data;
  const hasPlans = !!offered && (offered.plans.length > 0 || !!offered.reserved);
  // One possible answer is picked already: the reservation's plan, or the project's only plan.
  const plan = useMemo<PlanPick | undefined>(
    () =>
      hasPlans
        ? {
            key:
              planKey ??
              (offered!.reserved ? 'same' : offered!.plans.length === 1 ? offered!.plans[0]!.id : ''),
            note: planNote,
          }
        : undefined,
    [hasPlans, offered, planKey, planNote],
  );
  const picked = offered?.plans.find((p) => p.id === plan?.key);

  const reset = () => {
    setPlanKey(null);
    setPlanNote('');
    setContractDate(new Date());
    setAction(null);
    setNote('');
    setAt(null);
    setUnit(null);
    setValue('');
    setPages(emptyPages());
    setError(null);
  };

  const missing = useMemo(
    () => missingReason(i, { action, at, unit, value: digits(value), pages, plan }),
    [action, at, unit, value, pages, plan, i],
  );

  async function save() {
    if (!action || missing) return;
    const client = lead.client.name;
    if (isDeal) {
      const ok = await confirm({
        title: i.t('confirm.dealTitle', { kind: i.t(`actions.${action}`), client }),
        body: i.t('confirm.dealBody', {
          unit: unit?.code ?? '',
          status: i.t(`propStatus.${action === 'DONE_DEAL' ? 'SOLD' : 'RESERVED'}`),
        }),
        confirm: i.t('leads.saveAction'),
        cancel: i.t('common.cancel'),
      });
      if (!ok) return;
    } else if (action === 'NOT_INTERESTED') {
      const ok = await confirm({
        title: i.t('confirm.notInterestedTitle', { client }),
        body: i.t('confirm.notInterestedBody'),
        confirm: i.t('leads.saveAction'),
        cancel: i.t('common.cancel'),
      });
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.leads.action(lead.id, {
        action,
        note: note.trim() || null,
        callbackAt: action === 'CALL_BACK' && at ? at.toISOString() : null,
        deal:
          isDeal && unit
            ? { propertyId: unit.id, value: digits(value), plan: planChoice(plan, contractDate) }
            : null,
        contractAttachmentIds: isDeal
          ? pages.filter((p): p is NonNullable<Page> => !!p).map((p) => p.id)
          : undefined,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      refreshLeads();
      const msg = i.t(isDeal ? 'leads.savedDeal' : 'leads.savedFor', {
        action: i.t(`actions.${action}`),
        client,
      });
      reset();
      onSaved(msg);
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setError(errorText(e, i.t('common.error')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      ref={ref}
      title={`${i.t('leads.record')} · ${lead.client.name}`}
      snapPoints={['92%']}
      footer={
        <>
          <Button kind="secondary" label={i.t('common.cancel')} onPress={onCancel} grow />
          <Button
            label={i.t('leads.saveAction')}
            onPress={save}
            busy={busy}
            disabled={!!missing}
            grow
            haptic
            accessibilityHint={missing ?? undefined}
          />
        </>
      }
    >
      {error ? <Notice tone="error" text={error} onClose={() => setError(null)} /> : null}
      <PickList
        label={i.t('leads.whatHappened')}
        value={action}
        onChange={(a) => setAction(a)}
        options={LEAD_ACTIONS.map((a) => ({ key: a, label: i.t(`actions.${a}`) }))}
      />
      {action === 'CALL_BACK' ? (
        <DateTimeField
          label={i.t('leads.callbackDate')}
          value={at}
          onChange={setAt}
          minimumDate={new Date()}
        />
      ) : null}
      {isDeal ? (
        <>
          <UnitPicker
            leadId={lead.id}
            value={unit}
            onChange={(u) => {
              setUnit(u);
              setPlanKey(null);
              setValue(grouped(u.price));
            }}
          />
          <Field
            inSheet
            label={i.t('leads.dealValue')}
            value={value}
            onChangeText={(v) => setValue(grouped(digits(v)))}
            keyboardType="number-pad"
            hint={unit ? i.t('leads.listed', { p: grouped(unit.price) }) : undefined}
          />
          {unit && offered ? (
            hasPlans ? (
              <>
                <PickList
                  label={i.t('plans.pick')}
                  value={plan?.key || null}
                  onChange={setPlanKey}
                  options={[
                    ...(offered.reserved
                      ? [{ key: 'same', label: i.t('plans.same', { name: offered.reserved.name }) }]
                      : []),
                    ...offered.plans.map((p) => ({ key: p.id, label: p.name })),
                    { key: 'other', label: i.t('plans.different') },
                  ]}
                />
                {picked ? (
                  <>
                    <Text variant="small" tone="muted">
                      {planSummary(i, picked.steps)}
                    </Text>
                    <DateTimeField
                      label={i.t('plans.contractDate')}
                      value={contractDate}
                      onChange={setContractDate}
                      dateOnly
                    />
                  </>
                ) : null}
                {plan?.key === 'other' ? (
                  <Field
                    inSheet
                    label={i.t('plans.whatDifferent')}
                    value={planNote}
                    onChangeText={setPlanNote}
                    maxLength={500}
                  />
                ) : null}
              </>
            ) : (
              <Notice tone="info" text={i.t('plans.noneYet')} />
            )
          ) : null}
          <ContractPages pages={pages} onChange={setPages} onError={setError} />
          <Notice tone="info" text={i.t('leads.toFinance')} />
        </>
      ) : null}
      <Field
        inSheet
        label={i.t('leads.note')}
        value={note}
        onChangeText={setNote}
        multiline
        maxLength={2000}
      />
      {missing && action ? (
        <Text variant="small" tone="muted">
          {missing}
        </Text>
      ) : null}
    </Sheet>
  );
});

/** Available units for this lead, from Inventory, searched on the server. The picked one stays at the top. */
function UnitPicker({
  leadId,
  value,
  onChange,
}: {
  leadId: string;
  value: PropertyItem | null;
  onChange: (u: PropertyItem) => void;
}) {
  const c = useColors();
  const i = useI18n();
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 300);
  const units = useQuery({
    queryKey: ['units-for-lead', leadId, query],
    queryFn: () => api.inventory.properties({ forLead: leadId, q: query || undefined, limit: 20 }),
  });
  const items = units.data?.items ?? [];
  const list = value && !items.some((u) => u.id === value.id) ? [value, ...items] : items;
  return (
    <View style={{ gap: space.sm }}>
      <Field
        inSheet
        label={i.t('leads.unitFromInventory')}
        placeholder={i.t('leads.unitSearch')}
        value={q}
        onChangeText={setQ}
        autoCapitalize="none"
      />
      {units.isLoading ? <StateView loading /> : null}
      {!units.isLoading && !list.length ? (
        <Text tone="muted">{query ? i.t('leads.noUnitMatch') : i.t('leads.noUnits')}</Text>
      ) : null}
      <View style={[s.units, { borderColor: c.line }]}>
        {list.map((u, k) => {
          const on = value?.id === u.id;
          return (
            <Pressable
              key={u.id}
              onPress={() => onChange(u)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              android_ripple={{ color: c.sunken }}
              style={[
                s.unit,
                k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
                on && { backgroundColor: c.actionSoft },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" tone={on ? 'action' : 'ink'}>
                  {`${u.code} · ${i.t(`types.${u.propertyType}`)}`}
                </Text>
                <Text variant="small" tone="muted" numberOfLines={1}>
                  {[u.projectName, u.building, u.areaSqm ? `${u.areaSqm} m²` : null]
                    .filter(Boolean)
                    .join(i.sep)}
                </Text>
              </View>
              <Text variant="smallStrong" tabular>
                {`${i.money(u.price)} ${i.t('common.egp')}`}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  units: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.panel, overflow: 'hidden' },
  unit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: TAP + 12,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
});
