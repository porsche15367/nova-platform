import { Stack } from 'expo-router';
import { useI18n } from '@/lib/i18n';
import { useStackOptions } from '@/ui/stack-options';

export default function Layout() {
  const { t } = useI18n();
  const options = useStackOptions();
  return (
    <Stack screenOptions={options}>
      <Stack.Screen name="index" options={{ title: t('mobile.insights'), headerLargeTitleEnabled: true }} />
      <Stack.Screen name="view" options={{ title: '' }} />
    </Stack>
  );
}
