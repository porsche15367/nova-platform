import { Stack } from 'expo-router';
import { useI18n } from '@/lib/i18n';
import { isSalesman, rolesOf, useMe } from '@/lib/me';
import { useStackOptions } from '@/ui/stack-options';

export default function Layout() {
  const { t } = useI18n();
  const options = useStackOptions();
  const salesman = isSalesman(rolesOf(useMe().data));
  return (
    <Stack screenOptions={options}>
      <Stack.Screen name="index" options={{ title: salesman ? t('nav.myLeads') : t('nav.allLeads') }} />
    </Stack>
  );
}
