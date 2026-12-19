'use client';
import { fmtNumber } from '@/lib/i18n';

/**
 * Horizontal bars, one hue, labels on the bars' start side. Values are written out,
 * so nothing depends on reading the bar length alone.
 */
export function BarList({ items }: { items: Array<{ label: string; value: number; hint?: string }> }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {items.map((i) => (
        <li key={i.label} className="grid grid-cols-[minmax(120px,180px)_1fr_auto] items-center gap-3">
          <span className="truncate text-[13px]">{i.label}</span>
          <span className="h-3 rounded-sm bg-sunken" aria-hidden="true">
            <span className="block h-3 rounded-sm bg-action" style={{ width: `${(i.value / max) * 100}%` }} />
          </span>
          <span className="tabular min-w-10 text-end font-semibold">
            {fmtNumber(i.value)}
            {i.hint && <span className="ms-1 text-xs font-normal text-ink-muted">{i.hint}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
