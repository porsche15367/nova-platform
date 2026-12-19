'use client';
import { useState } from 'react';
import { mutate } from 'swr';
import { CONTRACT_PAGES_REQUIRED, DEAL_ACTIONS, LEAD_ACTIONS, type LeadAction, type LeadSummary } from '@nova/shared';
import { api, errorMessage } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Icon } from './icons';
import { Button, Field, Input, Notice, Textarea, cx } from './ui';

/** The salesman's 7 outcomes. Callback needs a date and time; deals need the 5 contract pages. */
export function ActionForm({ lead, onSaved }: { lead: LeadSummary; onSaved?: () => void }) {
  const { t } = useT();
  const [action, setAction] = useState<LeadAction | null>(null);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [unit, setUnit] = useState('');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [pages, setPages] = useState<Array<{ id: string; fileName: string } | null>>(Array(CONTRACT_PAGES_REQUIRED).fill(null));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const isDeal = action ? DEAL_ACTIONS.includes(action) : false;

  async function upload(i: number, file: File | undefined) {
    if (!file) return;
    try {
      const r = await api.attachments.upload(file, file.name);
      setPages((p) => p.map((x, j) => (j === i ? r : x)));
    } catch (e) {
      setMsg({ tone: 'error', text: errorMessage(e) });
    }
  }

  async function save() {
    if (!action) return;
    setBusy(true);
    setMsg(null);
    try {
      await api.leads.action(lead.id, {
        action,
        note: note || null,
        callbackAt: action === 'CALL_BACK' && date && time ? new Date(`${date}T${time}`).toISOString() : null,
        deal: isDeal ? { unit, value: Number(value.replace(/[^\d.]/g, '')) } : null,
        contractAttachmentIds: isDeal ? pages.filter(Boolean).map((p) => p!.id) : undefined,
      });
      setMsg({ tone: 'success', text: t('leads.saved') });
      setAction(null);
      setNote('');
      setPages(Array(CONTRACT_PAGES_REQUIRED).fill(null));
      await mutate((k) => Array.isArray(k) && ['leads', 'counts', 'perf', 'lead'].includes(k[0] as string));
      onSaved?.();
    } catch (e) {
      setMsg({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  const ready =
    !!action &&
    (action !== 'CALL_BACK' || (date && time)) &&
    (!isDeal || (unit && Number(value) > 0 && pages.every(Boolean)));

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-3 p-0 text-lg leading-7 font-semibold">{t('leads.whatHappened')}</legend>
        <div className="grid grid-cols-4 gap-2 max-sm:grid-cols-2">
          {LEAD_ACTIONS.map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={action === a}
              onClick={() => setAction(a)}
              className={cx(
                'min-h-10 rounded-lg border px-2 py-1.5 text-[13px] font-semibold max-sm:min-h-11',
                action === a ? 'border-action bg-action text-action-ink' : 'border-line-strong bg-surface text-ink hover:bg-sunken',
              )}
            >
              {t(`actions.${a}`)}
            </button>
          ))}
        </div>
      </fieldset>

      {action === 'CALL_BACK' && (
        <div className="flex flex-wrap gap-4">
          <Field label={t('leads.callbackDate')} className="flex-[1_1_180px]">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label={t('leads.time')} className="flex-[1_1_140px]">
            <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
          </Field>
        </div>
      )}

      {isDeal && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-4">
            <Field label={t('leads.unit')} className="flex-[1_1_160px]">
              <Input value={unit} onChange={(e) => setUnit(e.target.value)} required />
            </Field>
            <Field label={t('leads.dealValue')} className="flex-[1_1_160px]">
              <Input inputMode="numeric" dir="ltr" value={value} onChange={(e) => setValue(e.target.value)} required />
            </Field>
          </div>
          <div className="text-[13px] font-medium">{t('leads.contract')}</div>
          <div className="flex flex-wrap gap-2">
            {pages.map((p, i) => (
              <label
                key={i}
                className={cx(
                  'inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-[13px] font-semibold',
                  p ? 'border-positive bg-positive-soft text-positive' : 'border-dashed border-line-strong text-ink-muted hover:bg-sunken',
                )}
              >
                {p ? <Icon.check /> : <Icon.upload />}
                {p ? t('leads.pageAdded', { n: i + 1 }) : t('leads.addPage', { n: i + 1 })}
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  className="sr-only"
                  onChange={(e) => upload(i, e.target.files?.[0])}
                />
              </label>
            ))}
          </div>
          <Notice>{t('leads.toFinance')}</Notice>
        </div>
      )}

      <Field label={t('leads.note')}>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
      </Field>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <div>
        <Button onClick={save} disabled={!ready || busy}>
          {t('leads.saveAction')}
        </Button>
      </div>
    </div>
  );
}
