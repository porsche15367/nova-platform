import { useQuery } from '@tanstack/react-query';
import { ScrollView, View } from 'react-native';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { InfoList, ltr, SectionTitle, StateView } from '@/ui/bits';

/** The user's own profile: contact details and where they sit in each company. */
export default function Profile() {
  const i = useI18n();
  const q = useQuery({ queryKey: ['profile', 'me'], queryFn: () => api.profile.me() });
  const p = q.data;
  if (!p)
    return (
      <StateView
        loading={q.isLoading}
        error={q.error ? errorText(q.error, i.t('common.error')) : null}
        onRetry={() => void q.refetch()}
      />
    );
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: space.xl }}
    >
      <SectionTitle>{p.name}</SectionTitle>
      <View style={{ paddingHorizontal: space.lg }}>
        <InfoList
          rows={[
            [i.t('login.email'), ltr(p.email)],
            [i.t('common.phone'), p.phone ? ltr(p.phone) : '—'],
          ]}
        />
      </View>
      {p.placements.map((pl) => (
        <View key={pl.companyId + pl.role}>
          <SectionTitle>{pl.companyName}</SectionTitle>
          <View style={{ paddingHorizontal: space.lg }}>
            <InfoList
              rows={[
                [i.t('mobile.role'), i.t(`roles.${pl.role}`)],
                [i.t('common.team'), pl.unitPath.join(' › ')],
                [
                  i.t('mobile.reportsTo'),
                  pl.reportsTo ? `${pl.reportsTo.name} · ${i.t(`roles.${pl.reportsTo.role}`)}` : '—',
                ],
              ]}
            />
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
