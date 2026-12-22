import { BottomSheetTextInput } from '@gorhom/bottom-sheet';
import { forwardRef, useRef } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  type TextInputInstance,
  type ViewInstance,
  type TextInputProps,
} from 'react-native';
import { radius, type as T } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { useSheetScroll } from './sheet';
import { Text } from './text';

interface Props extends TextInputProps {
  label: string;
  hint?: string;
  error?: string | null;
  /** Inside a bottom sheet, so the sheet moves with the keyboard. */
  inSheet?: boolean;
}

/** A labelled text box with the web's .input look. The label is what screen readers say. */
export const Field = forwardRef<TextInputInstance, Props>(function Field(
  { label, hint, error, inSheet, style, multiline, onFocus, ...rest },
  ref,
) {
  const c = useColors();
  const sheet = useSheetScroll();
  const wrap = useRef<ViewInstance>(null);
  const Input = (inSheet ? BottomSheetTextInput : TextInput) as typeof TextInput;
  return (
    <View style={s.wrap} ref={wrap}>
      <Text variant="label">{label}</Text>
      <Input
        ref={ref}
        accessibilityLabel={label}
        accessibilityHint={hint}
        placeholderTextColor={c.inkMuted}
        selectionColor={c.action}
        multiline={multiline}
        onFocus={(e) => {
          if (inSheet) sheet?.reveal(wrap.current);
          onFocus?.(e);
        }}
        style={[
          T.body,
          s.input,
          {
            color: c.ink,
            backgroundColor: c.surface,
            borderColor: error ? c.urgent : c.lineStrong,
            textAlign: 'auto',
          },
          multiline && s.multi,
          style,
        ]}
        {...rest}
      />
      {error ? (
        <Text variant="small" tone="urgent">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="small" tone="muted">
          {hint}
        </Text>
      ) : null}
    </View>
  );
});

const s = StyleSheet.create({
  wrap: { gap: 6 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: radius.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  multi: { minHeight: 96, textAlignVertical: 'top' },
});
