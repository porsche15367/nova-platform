'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { NotificationItem } from '@nova/shared';
import { api, useApi } from '@/lib/api';
import { fmtAgo, useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { MoveLead } from '@/components/move-lead';
import { useNotificationText } from '@/lib/notification-text';
import { Button, Empty, PageHeader, Panel, cx } from '@/components/ui';

const FILTERS = ['ALL', 'CLOCK_EXPIRED', 'AUTO_SWITCHED', 'LEAD_ASSIGNED', 'CALLBACK_DUE', 'DEAL_CREATED'] as const;

export default function AlertsPage() {
  const { t, locale } = useT();
  const s = useSession();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('ALL');
  const [open, setOpen] = useState<string | null>(null);
  const { data, mutate } = useApi(['notifications', 'list'], () => api.notifications.list({ limit: 100 }));
  const items = (data?.items ?? []).filter((n) => filter === 'ALL' || n.type === filter);
  const text = useNotificationText();
  const canMove = s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER');

  async function markRead(n: NotificationItem) {
    if (!n.readAt) {
      await api.notifications.read([n.id]);
      await mutate();
    }
  }

  return (
    <>
      <PageHeader title={t('alerts.title')} subtitle={t('alerts.subtitle')}>
        <Button
          variant="secondary"
          onClick={async () => {
            await api.notifications.read('all');
            await mutate();
          }}
        >
          {t('alerts.markAll')}
        </Button>
      </PageHeader>
      <div role="tablist" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={cx('h-9 rounded-full border px-3 text-[13px] font-semibold', filter === f ? 'border-action bg-action text-action-ink' : 'border-line-strong bg-surface')}
          >
            {f === 'ALL' ? t('common.all') : t(`alerts.types.${f}`)}
          </button>
        ))}
      </div>
      <Panel className="overflow-hidden">
        {!data ? (
          <Empty>{t('common.loading')}</Empty>
        ) : !items.length ? (
          <Empty>{t('alerts.empty')}</Empty>
        ) : (
          <ul className="m-0 list-none p-0">
            {items.map((n) => (
              <li key={n.id} className={cx('border-b border-line last:border-b-0', !n.readAt && 'bg-action-soft/40')}>
                <div className="flex flex-wrap items-start gap-3 px-5 py-3">
                  <span
                    aria-hidden="true"
                    className={cx('mt-2 h-2 w-2 shrink-0 rounded-full', n.type === 'CLOCK_EXPIRED' ? 'bg-urgent' : n.readAt ? 'bg-transparent' : 'bg-action')}
                  />
                  <div className="min-w-0 flex-1">
                    <div className={cx('font-semibold', n.type === 'CLOCK_EXPIRED' && 'text-urgent')}>{text(n).title}</div>
                    <div className="text-[13px] text-ink-muted">{text(n).body}</div>
                    <div className="text-xs text-ink-muted">
                      {t(`alerts.types.${n.type}`)} · {fmtAgo(n.createdAt, locale)}
                    </div>
                  </div>
                  {n.leadId && (
                    <div className="flex items-center gap-2">
                      <Link href={canMove ? `/lead/${n.leadId}` : '/leads'} onClick={() => markRead(n)} className="text-[13px] font-semibold text-action">
                        {canMove ? t('common.seeHistory') : t('common.open')}
                      </Link>
                      {canMove && n.type === 'CLOCK_EXPIRED' && (
                        <Button
                          variant="move"
                          onClick={() => {
                            setOpen(open === n.id ? null : n.id);
                            void markRead(n);
                          }}
                        >
                          {t('common.moveLead')}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                {open === n.id && n.leadId && (
                  <div className="border-t border-line bg-surface px-5 py-4">
                    <MoveLead leadId={n.leadId} mode="move" onDone={() => setOpen(null)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
