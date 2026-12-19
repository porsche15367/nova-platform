'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { NotificationItem } from '@nova/shared';
import { useNotificationText } from '@/lib/notification-text';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { cx } from './ui';

/** Live alerts pop up at the bottom of the screen as they arrive, and stay in the Alerts page. */
export function Toasts() {
  const { t } = useT();
  const s = useSession();
  const text = useNotificationText();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const manager = s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER');

  useEffect(() => {
    const onNote = (e: Event) => {
      const n = (e as CustomEvent<NotificationItem>).detail;
      setItems((xs) => [n, ...xs].slice(0, 4));
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== n.id)), 12_000);
    };
    window.addEventListener('nova:notification', onNote);
    return () => window.removeEventListener('nova:notification', onNote);
  }, []);

  if (!items.length) return null;
  return (
    <div aria-live="polite" className="fixed end-4 bottom-4 z-50 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {items.map((n) => {
        const { title, body } = text(n);
        return (
          <div
            key={n.id}
            role="status"
            className={cx(
              'rounded-[14px] border bg-surface p-4 shadow-lg',
              n.type === 'CLOCK_EXPIRED' ? 'border-urgent' : 'border-line',
            )}
          >
            <div className={cx('font-semibold', n.type === 'CLOCK_EXPIRED' && 'text-urgent')}>{title}</div>
            <div className="text-[13px] text-ink-muted">{body}</div>
            <div className="mt-2 flex gap-3 text-[13px] font-semibold">
              {n.leadId && (
                <Link href={manager ? `/lead/${n.leadId}` : '/leads'} className="text-action">
                  {manager ? t('common.seeHistory') : t('common.open')}
                </Link>
              )}
              <button className="text-ink-muted" onClick={() => setItems((xs) => xs.filter((x) => x.id !== n.id))}>
                {t('common.close')}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
