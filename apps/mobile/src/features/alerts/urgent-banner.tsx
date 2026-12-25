import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useUrgent } from '@/lib/live';
import { useMe } from '@/lib/me';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Button } from '@/ui/button';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';
import { notificationHref } from './link';
import { alertLook, alertText } from './text';

/** A lead or a client payment that needs action now: shown above the tab bar until it's opened or put off. */
export function UrgentBanner() {
  const n = useUrgent((s) => s.current);
  const set = useUrgent((s) => s.set);
  const c = useColors();
  const i = useI18n();
  const me = useMe().data;
  const insets = useSafeAreaInsets();
  if (!n) return null;
  const text = alertText(i, n, me?.id);
  const href = notificationHref(n);
  return (
    <Animated.View
      entering={FadeInDown.duration(200)}
      exiting={FadeOutDown.duration(160)}
      style={[s.wrap, { bottom: insets.bottom + 64, backgroundColor: c.surface, borderColor: c.urgent }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
    >
      <View style={s.row}>
        <View style={[s.icon, { backgroundColor: c.urgentSoft }]}>
          <Icon name={alertLook(n).icon} size={20} color={c.urgent} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">{text.title}</Text>
          <Text variant="small" tone="muted">
            {text.body}
          </Text>
        </View>
      </View>
      <View style={s.row}>
        <Button kind="secondary" label={i.t('mobile.later')} onPress={() => set(null)} grow />
        {href ? (
          <Button
            kind="danger"
            label={i.t('common.open')}
            grow
            haptic
            onPress={() => {
              set(null);
              void api.notifications.read([n.id]).catch(() => undefined);
              router.push(href);
            }}
          />
        ) : null}
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  wrap: {
    position: 'absolute',
    start: space.md,
    end: space.md,
    borderWidth: 1.5,
    borderRadius: radius.panel,
    padding: space.md,
    gap: space.md,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
