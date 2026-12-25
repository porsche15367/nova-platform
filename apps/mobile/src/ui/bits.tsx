import type { LeadStatus } from '@nova/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useI18n } from '@/lib/i18n';
import { radius, space, type Colors } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Button } from './button';
import { Icon, type IconName } from './icon';
import { Text } from './text';

/** Keeps a phone number or code left to right inside Arabic text. */
export const ltr = (s: string) => `\u2066${s}\u2069`;

export function statusLook(c: Colors, st: LeadStatus): { bg: string; fg: string } {
  return {
    NEW: { bg: c.sunken, fg: c.ink },
    CALL_BACK: { bg: c.clockSoft, fg: c.clockInk },
    INTERESTED: { bg: c.positiveSoft, fg: c.positive },
    MEETING: { bg: c.actionSoft, fg: c.action },
    NOT_INTERESTED: { bg: c.sunken, fg: c.inkMuted },
    NOT_REACHABLE: { bg: c.reachSoft, fg: c.reach },
    RESERVATION: { bg: c.eoiSoft, fg: c.eoi },
    DONE_DEAL: { bg: c.positive, fg: c.actionInk },
  }[st];
}

/** The outcome badge, same colours as the web's nv-outcome. */
export function StatusBadge({ status }: { status: LeadStatus }) {
  const c = useColors();
  const { t } = useI18n();
  const l = statusLook(c, status);
  return <Badge label={t(`actions.${status}`)} bg={l.bg} fg={l.fg} />;
}

export function Badge({ label, bg, fg, icon }: { label: string; bg: string; fg: string; icon?: IconName }) {
  return (
    <View style={[s.badge, { backgroundColor: bg }]}>
      {icon ? <Icon name={icon} size={14} color={fg} /> : null}
      <Text variant="chip" style={{ color: fg }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** A ticking "now", every 20 seconds, so clocks count down without re-rendering the whole list each second. */
export function useNow(ms = 20_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/**
 * The response clock, from the server's deadline. Words carry the state ("12 min left", "Overdue 3 min"),
 * so it never relies on colour alone.
 */
export function ResponseClock({
  deadline,
  assignedAt,
  bar = true,
}: {
  deadline: string | null;
  assignedAt?: string | null;
  bar?: boolean;
}) {
  const c = useColors();
  const i = useI18n();
  const now = useNow();
  if (!deadline) return null;
  const end = new Date(deadline).getTime();
  const start = assignedAt ? new Date(assignedAt).getTime() : end - 15 * 60_000;
  const left = Math.ceil((end - now) / 60_000);
  const overdue = left <= 0;
  const low = !overdue && left <= 5;
  const frac = Math.max(0, Math.min(1, (end - now) / Math.max(1, end - start)));
  const chip = overdue
    ? { bg: c.urgent, fg: c.urgentInk }
    : low
      ? { bg: c.clockSoft, fg: c.clockInk }
      : { bg: c.actionSoft, fg: c.action };
  const fill = overdue ? c.urgent : low ? c.clock : c.action;
  const label = overdue
    ? i.t('clock.overdue', { n: i.dur(Math.max(1, -left)) })
    : i.t('clock.left', { n: i.dur(left) });
  return (
    <View style={s.clock}>
      <Badge label={label} bg={chip.bg} fg={chip.fg} icon="clock" />
      {bar ? (
        <View style={[s.track, { backgroundColor: c.sunken }]} accessibilityElementsHidden>
          <View style={[s.fill, { backgroundColor: fill, width: `${overdue ? 100 : frac * 100}%` }]} />
        </View>
      ) : null}
    </View>
  );
}

export type Tone = 'info' | 'error' | 'success' | 'warn';
export function Notice({ tone, text, onClose }: { tone: Tone; text: string; onClose?: () => void }) {
  const c = useColors();
  const { t } = useI18n();
  const l = {
    info: { bg: c.actionSoft, fg: c.action },
    error: { bg: c.urgentSoft, fg: c.urgent },
    success: { bg: c.positiveSoft, fg: c.positive },
    warn: { bg: c.clockSoft, fg: c.clockInk },
  }[tone];
  return (
    <View
      style={[s.notice, { backgroundColor: l.bg }]}
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
    >
      <Text variant="small" style={{ color: l.fg, flex: 1 }}>
        {text}
      </Text>
      {onClose ? (
        <Pressable
          onPress={onClose}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
        >
          <Icon name="x" size={18} color={l.fg} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Loading, empty and error, designed the same way on every screen. */
export function StateView({
  loading,
  error,
  empty,
  onRetry,
  icon = 'inbox',
}: {
  loading?: boolean;
  error?: string | null;
  empty?: string | null;
  onRetry?: () => void;
  icon?: IconName;
}) {
  const c = useColors();
  const { t } = useI18n();
  if (loading)
    return (
      <View style={s.state}>
        <ActivityIndicator color={c.action} />
      </View>
    );
  if (error)
    return (
      <View style={s.state}>
        <Icon name="info" size={28} color={c.urgent} />
        <Text align="center" tone="muted">
          {error}
        </Text>
        {onRetry ? <Button kind="secondary" label={t('mobile.retry')} onPress={onRetry} /> : null}
      </View>
    );
  if (empty)
    return (
      <View style={s.state}>
        <Icon name={icon} size={28} color={c.inkMuted} />
        <Text align="center" tone="muted">
          {empty}
        </Text>
      </View>
    );
  return null;
}

/** A titled block of label and value rows. */
export function InfoList({ rows }: { rows: Array<[string, ReactNode]> }) {
  const c = useColors();
  return (
    <View style={[s.panel, { backgroundColor: c.surface, borderColor: c.line }]}>
      {rows.map(([k, v], idx) => (
        // Two history lines can carry the same time, so the label alone isn't a key.
        <View
          key={`${idx} ${k}`}
          style={[s.infoRow, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}
        >
          <Text variant="small" tone="muted" style={s.infoKey}>
            {k}
          </Text>
          {typeof v === 'string' ? (
            <Text variant="body" style={s.infoVal}>
              {v}
            </Text>
          ) : (
            <View style={s.infoVal}>{v}</View>
          )}
        </View>
      ))}
    </View>
  );
}

export function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return (
    <View style={[s.panel, { backgroundColor: c.surface, borderColor: c.line }, style]}>{children}</View>
  );
}

export function SectionTitle({ children }: { children: string }) {
  return (
    <Text variant="label" tone="muted" style={s.section} accessibilityRole="header">
      {children}
    </Text>
  );
}

const s = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: radius.chip,
    paddingHorizontal: 8,
    paddingVertical: 1,
    alignSelf: 'flex-start',
  },
  clock: { alignItems: 'flex-end', gap: 4 },
  track: { height: 4, width: 88, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.control,
    padding: space.md,
  },
  state: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    padding: space.xl,
    minHeight: 200,
  },
  panel: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.panel, overflow: 'hidden' },
  infoRow: {
    flexDirection: 'row',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    alignItems: 'flex-start',
  },
  infoKey: { width: 112, paddingTop: 2 },
  infoVal: { flex: 1 },
  section: { marginTop: space.xl, marginBottom: space.sm, marginHorizontal: space.lg },
});
