import type { ErrorBoundaryProps } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useAuth } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Button } from './button';
import { Icon } from './icon';
import { Text } from './text';

/**
 * Shown instead of a blank screen (or a crash on the next launch) when a screen throws. It names the error, so a
 * tester's screenshot says what broke, and offers Try again and Sign out, which clears any stuck state.
 */
export function ErrorScreen({ error, retry }: ErrorBoundaryProps) {
  const c = useColors();
  const i = useI18n();
  return (
    <View style={[s.wrap, { backgroundColor: c.ground }]}>
      <ScrollView contentContainerStyle={s.body}>
        <Icon name="info" size={32} color={c.urgent} />
        <Text variant="title" align="center">
          {i.t('common.error')}
        </Text>
        <Text tone="muted" align="center" selectable>
          {error.message}
        </Text>
        <View style={s.actions}>
          <Button kind="primary" label={i.t('mobile.retry')} onPress={() => void retry()} grow />
          <Button
            kind="secondary"
            label={i.t('common.signOut')}
            onPress={() =>
              void useAuth
                .getState()
                .signOut({ serverToo: false })
                .then(() => retry())
            }
            grow
          />
        </View>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  // Plain padding, not SafeAreaView: at the root this renders outside the safe-area provider.
  wrap: { flex: 1, paddingTop: 48, paddingBottom: 24 },
  body: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  actions: { flexDirection: 'row', gap: space.sm, alignSelf: 'stretch', marginTop: space.md },
});
