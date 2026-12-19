'use client';
import { useState } from 'react';
import { LEAD_KINDS, LEAD_SOURCES, PROPERTY_TYPES, type CreateLeadInput, type DuplicateCheck, type LeadSource, type PropertyType } from '@nova/shared';
import { api, errorMessage, useApi } from '@/lib/api';
import { fmtAgo, useT } from '@/lib/i18n';
import { ResponseClock } from '@/components/clock';
import { useLeadText } from '@/components/lead-bits';
import { Button, Empty, Field, Input, Notice, OutcomeBadge, PageHeader, Panel, PanelTitle, Select, Stat, Table, Textarea } from '@/components/ui';
import { parseCsv } from '@/lib/csv';

export default function IntakePage() {
  const { t, locale } = useT();
  const txt = useLeadText();
  const { data: waiting, mutate } = useApi(['leads', 'waiting'], () => api.leads.list({ view: 'waiting' }), { refreshInterval: 30_000 });
  const { data: tree } = useApi(['tree'], () => api.org.tree());
  const sms = (tree?.people ?? []).filter((p) => p.role === 'SALES_MANAGER' && p.isActive);
  const [routeMsg, setRouteMsg] = useState<string | null>(null);
  const nearLimit = (waiting ?? []).filter((l) => l.clockDeadline && new Date(l.clockDeadline).getTime() - Date.now() < 5 * 60_000).length;

  return (
    <>
      <PageHeader title={t('intake.title')} subtitle={t('intake.subtitle')}>
        <CsvImport onDone={() => mutate()} />
      </PageHeader>
      <section className="grid grid-cols-3 gap-4 max-lg:grid-cols-1">
        <Stat label={t('intake.waiting')} value={waiting?.length ?? '—'} tone={nearLimit ? 'clock' : undefined} hint={nearLimit ? `${nearLimit} ≤ 5 ${t('common.min')}` : undefined} />
      </section>
      <div className="flex flex-wrap items-start gap-6">
        <AddLead onAdded={() => mutate()} />
        <Panel className="min-w-0 flex-[1.3_1_520px] overflow-hidden">
          <PanelTitle>{t('intake.waiting')}</PanelTitle>
          {routeMsg && (
            <div className="px-5 pt-3">
              <Notice tone="success">{routeMsg}</Notice>
            </div>
          )}
          {!waiting ? (
            <Empty>{t('common.loading')}</Empty>
          ) : !waiting.length ? (
            <Empty>{t('common.noData')}</Empty>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th>{t('common.client')}</th>
                  <th>{t('common.source')}</th>
                  <th>{t('common.clock')}</th>
                  <th>{t('intake.sendTo')}</th>
                </tr>
              </thead>
              <tbody>
                {waiting.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <span className="font-semibold">{l.client.name}</span>
                      <span className="block text-[13px] text-ink-muted">{txt.want(l)}</span>
                    </td>
                    <td>
                      {txt.source(l)}
                      <span className="block text-xs text-ink-muted">{fmtAgo(l.createdAt, locale)}</span>
                    </td>
                    <td>{l.clockDeadline ? <ResponseClock deadline={l.clockDeadline} assignedAt={l.assignedAt} /> : <span className="text-xs text-ink-muted">{t('clock.noClock')}</span>}</td>
                    <td>
                      <form
                        className="flex gap-2"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const to = String(new FormData(e.currentTarget).get('to'));
                          try {
                            await api.leads.assign(l.id, to);
                            setRouteMsg(t('intake.sent'));
                            await mutate();
                          } catch (err) {
                            setRouteMsg(errorMessage(err));
                          }
                        }}
                      >
                        <Select name="to" aria-label={t('intake.sendTo')} required defaultValue="">
                          <option value="" disabled>
                            {t('intake.sendTo')}
                          </option>
                          {sms.map((p) => (
                            <option key={p.userId} value={p.userId}>
                              {p.name}
                            </option>
                          ))}
                        </Select>
                        <Button type="submit">{t('common.send')}</Button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <div className="border-t border-line px-5 py-3 text-[13px] text-ink-muted">{t('intake.opsClock')}</div>
        </Panel>
      </div>
    </>
  );
}

function AddLead({ onAdded }: { onAdded: () => void }) {
  const { t } = useT();
  const [phone, setPhone] = useState('');
  const [check, setCheck] = useState<DuplicateCheck | null>(null);
  const [sendTo, setSendTo] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function runCheck() {
    if (phone.replace(/\D/g, '').length < 8) return;
    const r = await api.leads.checkPhone(phone);
    setCheck(r);
    setSendTo(null);
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const num = (k: string) => (f.get(k) ? Number(String(f.get(k)).replace(/[^\d]/g, '')) : null);
    const input: CreateLeadInput = {
      phone,
      clientName: check?.client?.name ?? String(f.get('clientName')),
      kind: (f.get('kind') as 'FRESH' | 'COLD') ?? 'FRESH',
      source: f.get('source') as LeadSource,
      propertyType: (f.get('propertyType') as PropertyType) || null,
      rooms: num('rooms'),
      bathrooms: num('bathrooms'),
      project: (f.get('project') as string) || null,
      developer: (f.get('developer') as string) || null,
      budgetMin: num('budgetMin'),
      budgetMax: num('budgetMax'),
      note: (f.get('note') as string) || null,
      sendToSalesmanId: sendTo,
    };
    setBusy(true);
    try {
      await api.leads.create(input);
      setMsg({ tone: 'success', text: sendTo ? t('intake.sent') : t('intake.added') });
      e.currentTarget.reset();
      setPhone('');
      setCheck(null);
      onAdded();
    } catch (err) {
      setMsg({ tone: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  const handlers = [...new Map((check?.requests ?? []).filter((r) => r.salesman).map((r) => [r.salesman!.id, r.salesman!])).values()];

  return (
    <Panel className="flex min-w-0 flex-[1_1_380px] flex-col gap-4 p-6">
      <h2 className="m-0 text-lg font-semibold">{t('intake.add')}</h2>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t('intake.phoneFirst')}>
          <Input dir="ltr" inputMode="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} onBlur={runCheck} />
        </Field>
        {check?.client ? (
          <div className="flex flex-col gap-2 rounded-lg bg-clock-soft p-4 text-[13px] text-clock-ink">
            <div className="font-semibold">{t('intake.existing', { name: check.client.name })}</div>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {check.requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2">
                  <OutcomeBadge status={r.status} />
                  {r.propertyType ? t(`types.${r.propertyType}`) : t('common.request')}
                  {r.project && `, ${r.project}`}
                  {r.salesman && ` · ${r.salesman.name}${r.team ? `, ${r.team.name}` : ''}`}
                </li>
              ))}
            </ul>
            <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
              {handlers.map((h) => (
                <label key={h.id} className="flex items-center gap-2">
                  <input type="radio" name="route" checked={sendTo === h.id} onChange={() => setSendTo(h.id)} />
                  {t('intake.sendSame', { name: h.name })}
                </label>
              ))}
              <label className="flex items-center gap-2">
                <input type="radio" name="route" checked={sendTo === null} onChange={() => setSendTo(null)} />
                {t('intake.routeFresh')}
              </label>
            </fieldset>
          </div>
        ) : check ? (
          <Notice>{t('intake.newClient')}</Notice>
        ) : null}
        {!check?.client && (
          <Field label={t('intake.clientName')}>
            <Input name="clientName" required minLength={2} />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('intake.leadSource')}>
            <Select name="source" required defaultValue="FACEBOOK">
              {LEAD_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {t(`sources.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('intake.kind')}>
            <Select name="kind" defaultValue="FRESH">
              {LEAD_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k === 'FRESH' ? t('leads.fresh') : t('leads.cold')}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('intake.lookingFor')}>
            <Select name="propertyType" defaultValue="">
              <option value="">—</option>
              {PROPERTY_TYPES.map((p) => (
                <option key={p} value={p}>
                  {t(`types.${p}`)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('intake.rooms')}>
              <Input name="rooms" type="number" min={0} max={50} />
            </Field>
            <Field label={t('intake.baths')}>
              <Input name="bathrooms" type="number" min={0} max={50} />
            </Field>
          </div>
          <Field label={t('intake.projectIf')}>
            <Input name="project" />
          </Field>
          <Field label={t('intake.developerIf')}>
            <Input name="developer" />
          </Field>
          <Field label={t('intake.budgetFrom')}>
            <Input name="budgetMin" inputMode="numeric" dir="ltr" />
          </Field>
          <Field label={t('intake.budgetTo')}>
            <Input name="budgetMax" inputMode="numeric" dir="ltr" />
          </Field>
        </div>
        <Field label={t('intake.noteSales')}>
          <Textarea name="note" maxLength={2000} />
        </Field>
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        <div>
          <Button type="submit" disabled={busy}>
            {t('intake.submit')}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function CsvImport({ onDone }: { onDone: () => void }) {
  const { t } = useT();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <label className="inline-flex h-10 cursor-pointer items-center rounded-lg border border-line-strong bg-surface px-4 font-semibold hover:bg-sunken" title={t('intake.importHint')}>
        {t('intake.importCsv')}
        <input
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              const rows = parseCsv(await file.text());
              const res = await api.leads.bulk(rows);
              setMsg(t('intake.imported', { ok: res.filter((r) => r.id).length, bad: res.filter((r) => r.error).length }));
              onDone();
            } catch (err) {
              setMsg(errorMessage(err));
            }
            e.target.value = '';
          }}
        />
      </label>
      {msg && <span className="text-[13px] text-ink-muted" role="status">{msg}</span>}
    </div>
  );
}
