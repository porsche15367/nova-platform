import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { fmtClock, fmtDay } from '@nova/shared';
import { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useI18n } from '@/lib/i18n';
import { radius, space } from '@/lib/theme';
import { useColors, useScheme } from '@/lib/use-theme';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';

interface Props {
  label: string;
  value: Date | null;
  onChange: (d: Date) => void;
  minimumDate?: Date;
  maximumDate?: Date;
  /** Only the day, such as a contract's date. */
  dateOnly?: boolean;
  /** Only the hour and minute, such as when someone came to work. */
  timeOnly?: boolean;
}

/**
 * The phone's own date and time pickers: the compact iOS pickers inline, and on Android the Material date
 * dialog followed by the time dialog.
 */
export function DateTimeField({
  label,
  value,
  onChange,
  minimumDate,
  maximumDate,
  dateOnly,
  timeOnly,
}: Props) {
  const c = useColors();
  const i = useI18n();
  const scheme = useScheme();
  // The iOS picker always shows a date and time, so the one it shows is the value: Save mustn't ask for it.
  useEffect(() => {
    if (Platform.OS === 'ios' && !value) onChange(nextHour());
  }, [value, onChange]);
  if (Platform.OS === 'ios') {
    return (
      <View style={s.wrap}>
        <Text variant="label">{label}</Text>
        <View style={s.iosRow}>
          <DateTimePicker
            value={value ?? nextHour()}
            mode={timeOnly ? 'time' : dateOnly ? 'date' : 'datetime'}
            display="compact"
            minimumDate={minimumDate}
            maximumDate={maximumDate}
            minuteInterval={timeOnly ? 1 : 5}
            accentColor={c.action}
            themeVariant={scheme}
            locale={i.locale === 'ar' ? 'ar_EG@numbers=latn' : 'en_GB'}
            onChange={(_, d) => d && onChange(d)}
            accessibilityLabel={label}
          />
        </View>
      </View>
    );
  }
  const pickTime = (day: Date) =>
    DateTimePickerAndroid.open({
      value: day,
      mode: 'time',
      is24Hour: false,
      onChange: (e, time) => {
        if (e.type !== 'set' || !time) return;
        const d = new Date(day);
        d.setHours(time.getHours(), time.getMinutes(), 0, 0);
        onChange(d);
      },
    });
  const pick = () => {
    const start = value ?? nextHour();
    if (timeOnly) return pickTime(start);
    DateTimePickerAndroid.open({
      value: start,
      mode: 'date',
      minimumDate,
      maximumDate,
      onChange: (e, day) => {
        if (e.type !== 'set' || !day) return;
        if (dateOnly) return onChange(day);
        pickTime(day);
      },
    });
  };
  const shown = !value
    ? null
    : timeOnly
      ? fmtClock(clockOf(value), i.locale)
      : dateOnly
        ? fmtDay(value.toLocaleDateString('en-CA'), i.locale)
        : i.dt(value.toISOString());
  return (
    <View style={s.wrap}>
      <Text variant="label">{label}</Text>
      <Pressable
        onPress={pick}
        android_ripple={{ color: c.sunken }}
        style={[s.button, { borderColor: c.lineStrong, backgroundColor: c.surface }]}
        accessibilityRole="button"
        accessibilityLabel={shown ? `${label}: ${shown}` : label}
      >
        <Icon name={timeOnly ? 'clock' : 'calendar'} size={20} color={c.action} />
        <Text tone={value ? 'ink' : 'muted'} tabular>
          {shown ?? i.t('leads.needDateTime')}
        </Text>
      </Pressable>
    </View>
  );
}

/** HH:MM of a picked time, as the server wants it. */
export const clockOf = (d: Date) =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

function nextHour() {
  const d = new Date();
  d.setHours(d.getHours() + 1, 0, 0, 0);
  return d;
}

const s = StyleSheet.create({
  wrap: { gap: 6 },
  iosRow: { flexDirection: 'row' },
  button: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: 1,
    borderRadius: radius.control,
    paddingHorizontal: 12,
  },
});
