import { ASSIGNED_WINDOWS, LEAD_SOURCES, PROPERTY_TYPES } from '@nova/shared';
import { forwardRef, useState } from 'react';
import { View } from 'react-native';
import { useI18n } from '@/lib/i18n';
import { usePrefs, type LeadView } from '@/lib/prefs';
import { space } from '@/lib/theme';
import { SectionTitle } from '@/ui/bits';
import { Button } from '@/ui/button';
import { ChipRow } from '@/ui/choice';
import { Sheet, type SheetRef } from '@/ui/sheet';

type F = Pick<LeadView, 'propertyType' | 'source' | 'assigned'>;
const ANY = '_any';

/** Property type, source and when the lead arrived. Applied when Show is tapped. */
export const FiltersSheet = forwardRef<SheetRef, { onDone: () => void }>(function FiltersSheet(
  { onDone },
  ref,
) {
  const i = useI18n();
  const view = usePrefs((s) => s.leadView);
  const setView = usePrefs((s) => s.setLeadView);
  const [draft, setDraft] = useState<F>(() => ({
    propertyType: view.propertyType,
    source: view.source,
    assigned: view.assigned,
  }));
  const sync = () =>
    setDraft({ propertyType: view.propertyType, source: view.source, assigned: view.assigned });
  const opts = <K extends string>(keys: readonly K[], label: (k: K) => string, any: string) => [
    { key: ANY as K | typeof ANY, label: any },
    ...keys.map((k) => ({ key: k as K | typeof ANY, label: label(k) })),
  ];
  return (
    <Sheet
      ref={ref}
      title={i.t('leads.filters')}
      onDismiss={sync}
      footer={
        <>
          <Button kind="secondary" label={i.t('leads.clearFilters')} onPress={() => setDraft({})} grow />
          <Button
            label={i.t('mobile.apply')}
            grow
            haptic
            onPress={() => {
              setView(draft);
              onDone();
            }}
          />
        </>
      }
    >
      <View style={{ gap: space.sm, marginHorizontal: -space.lg }}>
        <SectionTitle>{i.t('leads.lookingFor')}</SectionTitle>
        <ChipRow
          label={i.t('leads.lookingFor')}
          options={opts(PROPERTY_TYPES, (k) => i.t(`types.${k}`), i.t('leads.anyType'))}
          value={draft.propertyType ?? ANY}
          onChange={(k) =>
            setDraft((d) => ({ ...d, propertyType: k === ANY ? undefined : (k as F['propertyType']) }))
          }
        />
        <SectionTitle>{i.t('common.source')}</SectionTitle>
        <ChipRow
          label={i.t('common.source')}
          options={opts(LEAD_SOURCES, (k) => i.t(`sources.${k}`), i.t('leads.anySource'))}
          value={draft.source ?? ANY}
          onChange={(k) => setDraft((d) => ({ ...d, source: k === ANY ? undefined : (k as F['source']) }))}
        />
        <SectionTitle>{i.t('leads.assignedWhen')}</SectionTitle>
        <ChipRow
          label={i.t('leads.assignedWhen')}
          options={opts(ASSIGNED_WINDOWS, (k) => i.t(`leads.assigned${k}`), i.t('leads.anyTime'))}
          value={draft.assigned ?? ANY}
          onChange={(k) =>
            setDraft((d) => ({ ...d, assigned: k === ANY ? undefined : (k as F['assigned']) }))
          }
        />
      </View>
    </Sheet>
  );
});
