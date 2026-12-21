import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Icon } from './icon';
import { Text } from './text';

interface ToastState {
  text: string | null;
  tone: 'success' | 'error';
  show: (text: string, tone?: 'success' | 'error') => void;
  hide: () => void;
}

export const useToast = create<ToastState>()((set) => ({
  text: null,
  tone: 'success',
  show: (text, tone = 'success') => set({ text, tone }),
  hide: () => set({ text: null }),
}));

/** One message at the top of the screen that says what just happened, then goes away by itself. */
export function ToastHost() {
  const { text, tone, hide } = useToast();
  const c = useColors();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!text) return;
    const id = setTimeout(hide, 4000);
    return () => clearTimeout(id);
  }, [text, hide]);
  if (!text) return null;
  const l = tone === 'success' ? { bg: c.positive, fg: c.actionInk } : { bg: c.urgent, fg: c.urgentInk };
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { paddingTop: insets.top + space.sm }]}>
      <Animated.View
        entering={FadeInUp.duration(180)}
        exiting={FadeOutUp.duration(160)}
        style={[s.toast, { backgroundColor: l.bg }]}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
      >
        <Icon name={tone === 'success' ? 'check' : 'info'} size={18} color={l.fg} />
        <Text variant="smallStrong" style={{ color: l.fg, flex: 1 }}>
          {text}
        </Text>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  toast: {
    marginHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.panel,
  },
});
