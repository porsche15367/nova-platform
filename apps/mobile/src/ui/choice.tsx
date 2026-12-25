import * as Haptics from 'expo-haptics';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { radius, space, TAP } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Text } from './text';

export interface Option<K extends string> {
  key: K;
  label: string;
  count?: number;
  /** Shown in the urgent colour (Needs action now). */
  urgent?: boolean;
  /** Greyed (a count of 0, or Closed), still tappable. */
  muted?: boolean;
}

const tick = () => void Haptics.selectionAsync();

/** A segmented control in the brand look, the same on iOS and Android. */
export function Segmented<K extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Option<K>[];
  value: K;
  onChange: (k: K) => void;
  label: string;
}) {
  const c = useColors();
  return (
    <View
      style={[s.seg, { backgroundColor: c.sunken }]}
      accessibilityRole="tablist"
      accessibilityLabel={label}
    >
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            onPress={() => {
              if (!on) tick();
              onChange(o.key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.count != null ? `${o.label}, ${o.count}` : o.label}
            style={[s.segItem, on && { backgroundColor: c.surface, borderColor: c.line }]}
          >
            <Text variant={on ? 'smallStrong' : 'small'} tone={on ? 'ink' : 'muted'} numberOfLines={1}>
              {o.label}
              {o.count != null ? <Text variant="small" tone="muted" tabular>{`  ${o.count}`}</Text> : null}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A row of chips that scrolls sideways (the right way in Arabic). One is picked at a time. */
export function ChipRow<K extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Option<K>[];
  value: K;
  onChange: (k: K) => void;
  label: string;
}) {
  const c = useColors();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={s.chips}
      accessibilityRole="tablist"
      accessibilityLabel={label}
    >
      {options.map((o) => {
        const on = o.key === value;
        const look = o.urgent
          ? on
            ? { bg: c.urgent, border: c.urgent, fg: c.urgentInk }
            : { bg: c.surface, border: c.urgent, fg: c.urgent }
          : on
            ? { bg: c.action, border: c.action, fg: c.actionInk }
            : o.muted
              ? { bg: c.surface, border: c.line, fg: c.inkMuted }
              : { bg: c.surface, border: c.lineStrong, fg: c.ink };
        return (
          <Pressable
            key={o.key}
            onPress={() => {
              if (!on) tick();
              onChange(o.key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.count != null ? `${o.label}, ${o.count}` : o.label}
            hitSlop={{ top: 4, bottom: 4 }}
            style={[s.chip, { backgroundColor: look.bg, borderColor: look.border }]}
          >
            <Text variant="smallStrong" style={{ color: look.fg }} numberOfLines={1}>
              {o.label}
            </Text>
            {o.count != null ? (
              <Text variant="small" tabular style={{ color: look.fg, opacity: on ? 0.9 : 0.75 }}>
                {String(o.count)}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** A list of choices in a sheet, one picked, with a check on the picked one. */
export function PickList<K extends string>({
  options,
  value,
  onChange,
  label,
  titled,
}: {
  options: Option<K>[];
  value: K | null;
  onChange: (k: K) => void;
  label: string;
  /** Writes the label above the list, for a form with more than one question. */
  titled?: boolean;
}) {
  const c = useColors();
  const list = (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[s.pick, { borderColor: c.line }]}>
      {options.map((o, i) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            onPress={() => {
              tick();
              onChange(o.key);
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            android_ripple={{ color: c.sunken }}
            style={[
              s.pickRow,
              i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
              on && { backgroundColor: c.actionSoft },
            ]}
          >
            <Text variant={on ? 'bodyStrong' : 'body'} tone={on ? 'action' : 'ink'} style={{ flex: 1 }}>
              {o.label}
            </Text>
            <View style={[s.radio, { borderColor: on ? c.action : c.lineStrong }]}>
              {on ? <View style={[s.dot, { backgroundColor: c.action }]} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
  if (!titled) return list;
  return (
    <View style={{ gap: space.sm }}>
      <Text variant="label">{label}</Text>
      {list}
    </View>
  );
}

const s = StyleSheet.create({
  seg: { flexDirection: 'row', borderRadius: radius.control + 2, padding: 3, gap: 3 },
  segItem: {
    flex: 1,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: 'transparent',
    paddingHorizontal: 6,
  },
  chips: { gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.xs },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  pick: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.panel, overflow: 'hidden' },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: TAP + 4,
    paddingHorizontal: space.lg,
    gap: space.md,
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
