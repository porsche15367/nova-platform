import { StyleSheet, View } from 'react-native';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Text } from './text';

export interface Tile {
  label: string;
  value: string;
  /** Under the value, e.g. "Target 10 a day". */
  hint?: string;
  /** Progress toward a target, 0 to 1 and over: shows a bar. */
  pct?: number;
  tone?: 'urgent' | 'positive';
}

/** Two tiles a row: a number, its label and, with a target, a progress bar. */
export function StatTiles({ tiles }: { tiles: Tile[] }) {
  const c = useColors();
  return (
    <View style={s.grid}>
      {tiles.map((t) => {
        const met = t.pct != null && t.pct >= 1;
        return (
          <View
            key={t.label}
            style={[s.tile, { backgroundColor: c.surface, borderColor: c.line }]}
            accessible
            accessibilityLabel={`${t.label}: ${t.value}${t.hint ? `, ${t.hint}` : ''}`}
          >
            <Text variant="small" tone="muted">
              {t.label}
            </Text>
            <Text variant="title" tabular tone={t.tone ?? (met ? 'positive' : 'ink')}>
              {t.value}
            </Text>
            {t.hint ? (
              <Text variant="small" tone="muted">
                {t.hint}
              </Text>
            ) : null}
            {t.pct != null ? (
              <View style={[s.track, { backgroundColor: c.sunken }]}>
                <View
                  style={[
                    s.fill,
                    { width: `${Math.min(1, t.pct) * 100}%`, backgroundColor: met ? c.positive : c.action },
                  ]}
                />
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/** Horizontal bars for counts by status or source, longest first. A hint stands after the number, such as "40% of leads". */
export function Bars({ rows }: { rows: Array<{ label: string; value: number; hint?: string }> }) {
  const c = useColors();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <View style={[s.bars, { backgroundColor: c.surface, borderColor: c.line }]}>
      {rows.map((r) => (
        <View
          key={r.label}
          style={s.barRow}
          accessible
          accessibilityLabel={`${r.label}: ${r.value}${r.hint ? `, ${r.hint}` : ''}`}
        >
          <View style={s.barHead}>
            <Text variant="small">{r.label}</Text>
            <Text variant="small" tabular tone="muted">
              {r.hint ? `${r.value} · ${r.hint}` : String(r.value)}
            </Text>
          </View>
          <View style={[s.track, { backgroundColor: c.sunken, marginTop: 0 }]}>
            <View style={[s.fill, { width: `${(r.value / max) * 100}%`, backgroundColor: c.action }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, padding: space.lg },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.panel,
    padding: space.md,
    gap: 2,
  },
  track: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 6 },
  fill: { height: 6, borderRadius: 3 },
  bars: {
    marginHorizontal: space.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.panel,
    padding: space.md,
    gap: space.md,
  },
  barRow: { gap: 4 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between' },
});
