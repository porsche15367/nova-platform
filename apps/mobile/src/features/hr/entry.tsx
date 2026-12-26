import type { HrTone } from '@nova/shared';
import type { UseQueryResult } from '@tanstack/react-query';
import { Children, type ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useI18n } from '@/lib/i18n';
import { refreshHr } from '@/lib/query';
import { space } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { useColors } from '@/lib/use-theme';
import { Badge, Panel, StateView } from '@/ui/bits';
import { Text } from '@/ui/text';
import { hrMessage, toneLook } from './use-hr';

/** One page of My work: loading and refusals until there is something to show, and pull to refresh. */
export function HrPage<T>({ q, children }: { q: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  const c = useColors();
  const i = useI18n();
  const pull = usePullRefresh(async () => {
    refreshHr();
    await q.refetch();
  });
  if (q.data === undefined)
    return (
      <StateView
        loading={q.isLoading}
        error={q.error ? hrMessage(i, q.error) : null}
        onRetry={() => void q.refetch()}
      />
    );
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: space.xl }}
      refreshControl={<RefreshControl {...pull} tintColor={c.action} colors={[c.action]} />}
    >
      {children(q.data)}
    </ScrollView>
  );
}

export function ToneBadge({ text, tone }: { text: string; tone: HrTone }) {
  const l = toneLook(useColors(), tone);
  return <Badge label={text} bg={l.bg} fg={l.fg} />;
}

/** Rows in one panel with a line between them, or one line of text when there are none. */
export function Entries({ children, empty }: { children: ReactNode; empty: string }) {
  const c = useColors();
  const rows = Children.toArray(children);
  return (
    <Panel style={s.panel}>
      {rows.length ? (
        rows.map((row, n) => (
          <View key={n} style={n > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }}>
            {row}
          </View>
        ))
      ) : (
        <Text tone="muted" style={s.entry}>
          {empty}
        </Text>
      )}
    </Panel>
  );
}

/** What it is, where it stands, a few lines about it, and what can be done with it. */
export function Entry({
  title,
  badge,
  value,
  lines = [],
  side,
  children,
}: {
  title: string;
  badge?: { text: string; tone: HrTone } | null;
  value?: string;
  lines?: Array<string | null | undefined | false>;
  /** One small thing to do, beside the lines. */
  side?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <View style={s.entry}>
      <View style={s.head}>
        <Text variant="bodyStrong" style={s.title}>
          {title}
        </Text>
        {value ? (
          <Text variant="bodyStrong" tabular>
            {value}
          </Text>
        ) : null}
        {badge ? <ToneBadge {...badge} /> : null}
      </View>
      <View style={s.body}>
        <View style={s.lines}>
          {lines.map((l, n) =>
            l ? (
              <Text key={n} variant="small" tone="muted">
                {l}
              </Text>
            ) : null,
          )}
        </View>
        {side}
      </View>
      {Children.toArray(children).length ? <View style={s.actions}>{children}</View> : null}
    </View>
  );
}

/** A quiet action inside a row, such as taking a request back. */
export function LinkAction({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      style={({ pressed }) => [s.link, (pressed || disabled) && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
    >
      <Text variant="smallStrong" tone="action">
        {label}
      </Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  panel: { marginHorizontal: space.lg },
  entry: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: 2 },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  title: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  body: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md },
  lines: { flex: 1, gap: 2 },
  link: { minHeight: 28, justifyContent: 'center' },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.md,
    rowGap: space.sm,
    marginTop: space.xs,
  },
});
