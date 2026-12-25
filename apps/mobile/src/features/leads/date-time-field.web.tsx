import { fmtDay } from '@nova/shared';
import { useI18n } from '@/lib/i18n';
import { Field } from '@/ui/field';

/** The web preview has no native pickers: a plain text box (YYYY-MM-DD HH:MM). */
export function DateTimeField({
  label,
  value,
  onChange,
  dateOnly,
}: {
  label: string;
  value: Date | null;
  onChange: (d: Date) => void;
  minimumDate?: Date;
  maximumDate?: Date;
  dateOnly?: boolean;
}) {
  const i = useI18n();
  return (
    <Field
      inSheet
      label={label}
      placeholder="2026-12-24 14:30"
      defaultValue={
        !value
          ? ''
          : dateOnly
            ? fmtDay(value.toLocaleDateString('en-CA'), i.locale)
            : i.dt(value.toISOString())
      }
      onChangeText={(v) => {
        const d = new Date(v.replace(' ', 'T'));
        if (!Number.isNaN(d.getTime())) onChange(d);
      }}
    />
  );
}
