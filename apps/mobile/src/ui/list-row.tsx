import { Pressable, StyleSheet, View } from 'react-native';
import { space, TAP } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Icon, type IconName } from './icon';
import { Text } from './text';

/** A settings-style row: icon, label, optional value, and a chevron when it opens something. */
export function ListRow({
  icon,
  label,
  value,
  onPress,
  danger,
  first,
}: {
  icon: IconName;
  label: string;
  value?: string;
  onPress?: () => void;
  danger?: boolean;
  first?: boolean;
}) {
  const c = useColors();
  const fg = danger ? c.urgent : c.ink;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      android_ripple={{ color: c.sunken }}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={value ? `${label}, ${value}` : label}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: pressed ? c.sunken : c.surface },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
      ]}
    >
      <Icon name={icon} size={20} color={danger ? c.urgent : c.action} />
      <Text style={{ flex: 1, color: fg }}>{label}</Text>
      {value ? (
        <Text variant="small" tone="muted">
          {value}
        </Text>
      ) : null}
      {onPress && !danger ? <Icon name="chevron" rotate={-90} size={18} color={c.lineStrong} /> : null}
    </Pressable>
  );
}

export function ListGroup({ children }: { children: React.ReactNode }) {
  const c = useColors();
  return <View style={[s.group, { borderColor: c.line, backgroundColor: c.surface }]}>{children}</View>;
}

const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: TAP + 8,
    paddingHorizontal: space.lg,
  },
  group: {
    marginHorizontal: space.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    overflow: 'hidden',
  },
});
