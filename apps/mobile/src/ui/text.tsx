import { Text as RNText, type TextProps, type TextStyle } from 'react-native';
import { useColors } from '@/lib/use-theme';
import { type as T, tabular as tab } from '@/lib/theme';

type Variant = keyof typeof T;
type Tone = 'ink' | 'muted' | 'action' | 'urgent' | 'positive' | 'clock' | 'onAction';

interface Props extends TextProps {
  variant?: Variant;
  tone?: Tone;
  tabular?: boolean;
  align?: TextStyle['textAlign'];
}

/** All text in the app: Readex Pro, the token colours, and start-aligned so Arabic reads right to left. */
export function Text({ variant = 'body', tone = 'ink', tabular, align, style, ...rest }: Props) {
  const c = useColors();
  const color = {
    ink: c.ink,
    muted: c.inkMuted,
    action: c.action,
    urgent: c.urgent,
    positive: c.positive,
    clock: c.clockInk,
    onAction: c.actionInk,
  }[tone];
  return (
    <RNText
      {...rest}
      maxFontSizeMultiplier={1.6}
      style={[T[variant], { color, textAlign: align ?? 'auto' }, tabular && tab, style]}
    />
  );
}
