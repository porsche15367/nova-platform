'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { Icon } from './icons';
import { cx } from './ui';

/** Re-render every 20 seconds so clocks count down. */
export function useNow(ms = 20_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/**
 * The response clock: the one loud thing on screen. A chip plus a bar that drains.
 * Words carry the state, so it never relies on colour alone.
 */
export function ResponseClock({
  deadline,
  assignedAt,
  bar = true,
}: {
  deadline: string | null;
  assignedAt: string | null;
  bar?: boolean;
}) {
  const { t } = useT();
  const now = useNow();
  if (!deadline) return null;
  const end = new Date(deadline).getTime();
  const start = assignedAt ? new Date(assignedAt).getTime() : end - 15 * 60_000;
  const leftMin = Math.ceil((end - now) / 60_000);
  const frac = Math.max(0, Math.min(1, (end - now) / Math.max(1, end - start)));
  const overdue = leftMin <= 0;
  const low = !overdue && leftMin <= 5;
  const chip = overdue ? 'bg-urgent text-urgent-ink' : low ? 'bg-clock-soft text-clock-ink' : 'bg-action-soft text-action';
  const fill = overdue ? 'bg-urgent' : low ? 'bg-clock' : 'bg-action';
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <span className={cx('inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-xs leading-[18px] font-semibold whitespace-nowrap', chip)}>
        <Icon.clock />
        {overdue ? t('clock.overdue', { n: Math.max(1, -leftMin) }) : t('clock.left', { n: leftMin })}
      </span>
      {bar && (
        <span aria-hidden="true" className="h-1 w-[88px] rounded-sm bg-sunken">
          <span className={cx('block h-1 rounded-sm', fill)} style={{ width: `${overdue ? 100 : frac * 100}%` }} />
        </span>
      )}
    </span>
  );
}
