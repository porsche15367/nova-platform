import * as Haptics from 'expo-haptics';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { radius, TAP } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Icon, type IconName } from './icon';
import { Text } from './text';

export type ButtonKind = 'primary' | 'secondary' | 'move' | 'danger' | 'ghost';

interface Props {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: IconName;
  disabled?: boolean;
  busy?: boolean;
  /** Fills the row it's in. */
  grow?: boolean;
  /** Icon over a short label, for a row of actions in a bottom bar. */
  stacked?: boolean;
  /** A light tap on press, for the main action on a screen. */
  haptic?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
}

/** The web's btn variants: primary, secondary, move (urgent outline), danger and ghost. At least 48 tall. */
export function Button({
  label,
  onPress,
  kind = 'primary',
  icon,
  disabled,
  busy,
  grow,
  stacked,
  haptic,
  accessibilityLabel,
  accessibilityHint,
  style,
}: Props) {
  const c = useColors();
  const look = {
    primary: { bg: c.action, border: c.action, fg: c.actionInk, ripple: c.actionHover },
    secondary: { bg: c.surface, border: c.lineStrong, fg: c.ink, ripple: c.sunken },
    move: { bg: c.surface, border: c.urgent, fg: c.urgent, ripple: c.urgentSoft },
    danger: { bg: c.urgent, border: c.urgent, fg: c.urgentInk, ripple: c.urgentSoft },
    ghost: { bg: 'transparent', border: 'transparent', fg: c.action, ripple: c.actionSoft },
  }[kind];
  const off = disabled || busy;
  return (
    <Pressable
      onPress={() => {
        if (haptic) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      android_ripple={{ color: look.ripple }}
      style={({ pressed }) => [
        s.base,
        { backgroundColor: look.bg, borderColor: look.border, opacity: off ? 0.5 : 1 },
        grow && s.grow,
        stacked && s.stacked,
        pressed && Platform.OS === 'ios' && s.pressed,
        style,
      ]}
    >
      <View style={stacked ? s.innerStacked : s.inner}>
        {busy ? (
          <ActivityIndicator color={look.fg} />
        ) : icon ? (
          <Icon name={icon} size={20} color={look.fg} />
        ) : null}
        <Text variant={stacked ? 'chip' : 'bodyStrong'} style={{ color: look.fg }} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  base: {
    minHeight: TAP + 4,
    borderRadius: radius.control,
    borderWidth: 1,
    paddingHorizontal: 16,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  grow: { flex: 1 },
  pressed: { opacity: 0.75, transform: [{ scale: 0.98 }] },
  stacked: { paddingHorizontal: 8, minWidth: 72 },
  innerStacked: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  inner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});
