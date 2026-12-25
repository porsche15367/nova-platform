import { Stack } from 'expo-router';
import { useI18n } from '@/lib/i18n';
import { collectsFirst, isSalesman, rolesOf, useMe } from '@/lib/me';
import { useStackOptions } from '@/ui/stack-options';

export default function Layout() {
  const { t } = useI18n();
  const options = useStackOptions();
  const me = useMe().data;
  const title = collectsFirst(me)
    ? t('nav.collect')
    : isSalesman(rolesOf(me))
      ? t('nav.myLeads')
      : t('nav.allLeads');
  return (
    <Stack screenOptions={options}>
      <Stack.Screen name="index" options={{ title }} />
    </Stack>
  );
}
