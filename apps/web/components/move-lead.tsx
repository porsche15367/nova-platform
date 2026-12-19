'use client';
import { useState } from 'react';
import { mutate } from 'swr';
import { api, errorMessage, useApi } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Button, Field, Input, Notice, Select } from './ui';

/**
 * Hand a lead to someone. Lists only people this user may hand it to, least loaded first.
 * mode "assign" routes down the chain; "move" asks for a reason; "recycle" is for closed-out leads.
 */
export function MoveLead({ leadId, mode, onDone, compact }: { leadId: string; mode: 'assign' | 'move' | 'recycle'; onDone?: () => void; compact?: boolean }) {
  const { t } = useT();
  const { data: targets } = useApi(['targets', leadId], () => api.leads.targets(leadId));
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const list = (targets ?? []).filter((x) => mode !== 'recycle' || x.role === 'SALESMAN');

  async function go() {
    setBusy(true);
    setMsg(null);
    try {
      if (mode === 'recycle') await api.leads.recycle(leadId, to, reason || undefined);
      else await api.leads.assign(leadId, to, reason || undefined);
      setMsg({ tone: 'success', text: mode === 'assign' ? t('intake.sent') : t('history.moved') });
      await mutate((k) => Array.isArray(k) && ['leads', 'lead', 'dashboard', 'targets', 'notifications'].includes(k[0] as string));
      onDone?.();
    } catch (e) {
      setMsg({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  const select = (
    <Select aria-label={t('history.moveTo')} value={to} onChange={(e) => setTo(e.target.value)} className={compact ? 'min-w-44' : 'w-full'}>
      <option value="" disabled>
        {mode === 'assign' ? t('manage.assignTo') : t('history.moveTo')}
      </option>
      {list.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}, {x.teamName ?? t(`roles.${x.role}`)} ({x.openFresh})
        </option>
      ))}
    </Select>
  );

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {select}
        <Button onClick={go} disabled={!to || busy}>
          {t('common.send')}
        </Button>
        {msg && <span className={msg.tone === 'error' ? 'text-[13px] text-urgent' : 'text-[13px] text-positive'} role="status">{msg.text}</span>}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <Field label={t('history.moveTo')}>{select}</Field>
      {mode !== 'assign' && (
        <Field label={t('common.reason')}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required={mode === 'move'} />
        </Field>
      )}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <div>
        <Button variant={mode === 'assign' ? 'primary' : 'move'} onClick={go} disabled={!to || busy || (mode === 'move' && !reason.trim())}>
          {mode === 'recycle' ? t('common.recycle') : mode === 'assign' ? t('common.send') : t('common.moveLead')}
        </Button>
      </div>
    </div>
  );
}
