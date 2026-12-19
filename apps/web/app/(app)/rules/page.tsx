'use client';
import { useEffect, useState } from 'react';
import type { CompanyRules, Role } from '@nova/shared';
import { api, errorMessage, useApi } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { Button, Empty, Field, Input, Notice, PageHeader, Panel, PanelTitle, Select, Table } from '@/components/ui';

const ALERT_ROLES: Array<Role | 'CEO'> = ['TEAM_LEADER', 'SALES_MANAGER', 'DIRECTOR', 'GM', 'CEO'];
const RECYCLE_ROLES: Role[] = ['TEAM_LEADER', 'SALES_MANAGER', 'DIRECTOR', 'GM'];
const STEPS = ['sameTeam', 'sameUnit', 'otherUnit'] as const;

export default function RulesPage() {
  const { t } = useT();
  const s = useSession();
  const { data, mutate } = useApi(['rules'], () => api.settings.rules());
  const [r, setR] = useState<CompanyRules | null>(null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  useEffect(() => {
    if (data && !r) setR(data);
  }, [data, r]);
  const canEdit = s.has('GM', 'CEO');
  if (!r) return <PageHeader title={t('rules.title')} subtitle={t('common.loading')} />;

  const set = (patch: Partial<CompanyRules>) => setR({ ...r, ...patch });
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  async function save() {
    try {
      const saved = await api.settings.updateRules(r!);
      setR(saved);
      await mutate(saved);
      setMsg({ tone: 'success', text: t('rules.saved') });
    } catch (e) {
      setMsg({ tone: 'error', text: errorMessage(e) });
    }
  }

  return (
    <>
      <PageHeader title={t('rules.title')} subtitle={t('rules.subtitle')}>
        {canEdit && <Button onClick={save}>{t('common.save')}</Button>}
      </PageHeader>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <fieldset disabled={!canEdit} className="m-0 grid grid-cols-2 gap-6 border-0 p-0 max-lg:grid-cols-1">
        <Panel>
          <PanelTitle>{t('rules.clock')}</PanelTitle>
          <div className="flex flex-col gap-4 p-5">
            <Field label={t('rules.clockMinutes')}>
              <Input type="number" min={1} max={1440} value={r.clockMinutes} onChange={(e) => set({ clockMinutes: Number(e.target.value) })} className="w-32" />
            </Field>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={r.coldCallsUseClock} onChange={(e) => set({ coldCallsUseClock: e.target.checked })} />
              <span>
                {t('rules.coldClock')}
                <span className="block text-[13px] text-ink-muted">{t('rules.coldClockHint')}</span>
              </span>
            </label>
          </div>
        </Panel>
        <Panel>
          <PanelTitle>{t('rules.who')}</PanelTitle>
          <div className="flex flex-col gap-2 p-5">
            <p className="m-0 text-[13px] text-ink-muted">{t('rules.whoHint')}</p>
            {ALERT_ROLES.map((role) => (
              <label key={role} className="flex items-center gap-2">
                <input type="checkbox" checked={r.alertRoles.includes(role)} onChange={() => set({ alertRoles: toggle(r.alertRoles, role) })} />
                {t(`roles.${role}`)}
              </label>
            ))}
          </div>
        </Panel>
        <Panel>
          <PanelTitle>{t('rules.auto')}</PanelTitle>
          <div className="flex flex-col gap-3 p-5">
            <p className="m-0 text-[13px] text-ink-muted">{t('rules.autoHint')}</p>
            {STEPS.map((k, i) => (
              <div key={k} className="flex flex-wrap items-center gap-3">
                <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-full bg-action-soft text-[13px] font-semibold text-action">
                  {i + 1}
                </span>
                <label className="flex flex-1 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={r.autoSwitch[k].enabled}
                    onChange={(e) => set({ autoSwitch: { ...r.autoSwitch, [k]: { ...r.autoSwitch[k], enabled: e.target.checked } } })}
                  />
                  {t(`rules.${k}`)}
                </label>
                <label className="flex items-center gap-2 text-[13px] text-ink-muted">
                  {t('rules.after')}
                  <Input
                    type="number"
                    min={0}
                    max={1440}
                    className="w-20"
                    value={r.autoSwitch[k].afterMinutes}
                    onChange={(e) => set({ autoSwitch: { ...r.autoSwitch, [k]: { ...r.autoSwitch[k], afterMinutes: Number(e.target.value) } } })}
                  />
                </label>
              </div>
            ))}
          </div>
        </Panel>
        <Panel>
          <PanelTitle>{t('rules.targets')}</PanelTitle>
          <div className="flex flex-col gap-4 p-5">
            <div className="flex flex-wrap gap-4">
              <Field label={t('rules.interestedDay')}>
                <Input type="number" min={0} value={r.targets.interestedPerDay} onChange={(e) => set({ targets: { ...r.targets, interestedPerDay: Number(e.target.value) } })} className="w-28" />
              </Field>
              <Field label={t('rules.meetingsWeek')}>
                <Input type="number" min={0} value={r.targets.meetingsPerWeek} onChange={(e) => set({ targets: { ...r.targets, meetingsPerWeek: Number(e.target.value) } })} className="w-28" />
              </Field>
            </div>
            <p className="m-0 text-[13px] text-ink-muted">{t('rules.targetsHint')}</p>
          </div>
        </Panel>
        <Panel>
          <PanelTitle>{t('rules.recycling')}</PanelTitle>
          <div className="flex flex-col gap-2 p-5">
            <span className="text-[13px] font-medium">{t('rules.recycleRoles')}</span>
            {RECYCLE_ROLES.map((role) => (
              <label key={role} className="flex items-center gap-2">
                <input type="checkbox" checked={r.recycleRoles.includes(role)} onChange={() => set({ recycleRoles: toggle(r.recycleRoles, role) })} />
                {t(`roles.${role}`)}
              </label>
            ))}
          </div>
        </Panel>
      </fieldset>
      <PersonalTargets />
    </>
  );
}

function PersonalTargets() {
  const { t } = useT();
  const { data, mutate } = useApi(['targets'], () => api.settings.targets());
  const { data: tree } = useApi(['tree'], () => api.org.tree());
  const salesmen = (tree?.people ?? []).filter((p) => p.role === 'SALESMAN' && p.isActive);
  return (
    <Panel className="overflow-hidden">
      <PanelTitle>{t('rules.personal')}</PanelTitle>
      {data && data.length > 0 ? (
        <Table>
          <thead>
            <tr>
              <th>{t('manage.name')}</th>
              <th>{t('rules.interestedDay')}</th>
              <th>{t('rules.meetingsWeek')}</th>
              <th>{t('common.reason')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id}>
                <td className="font-semibold">{p.name}</td>
                <td>{p.interestedPerDay}</td>
                <td>{p.meetingsPerWeek}</td>
                <td className="text-ink-muted">{p.reason}</td>
                <td>
                  <Button variant="ghost" onClick={async () => { await api.settings.removeTarget(p.userId); await mutate(); }}>
                    {t('common.close')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Empty>{t('common.noData')}</Empty>
      )}
      <form
        className="flex flex-wrap items-end gap-3 border-t border-line p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          await api.settings.setTarget({
            userId: String(f.get('userId')),
            interestedPerDay: Number(f.get('i')),
            meetingsPerWeek: Number(f.get('m')),
            reason: String(f.get('reason') || '') || null,
          });
          e.currentTarget.reset();
          await mutate();
        }}
      >
        <Field label={t('common.salesman')}>
          <Select name="userId" required defaultValue="">
            <option value="" disabled>
              —
            </option>
            {salesmen.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('perf.interested')}>
          <Input name="i" type="number" min={0} required className="w-24" />
        </Field>
        <Field label={t('perf.meetings')}>
          <Input name="m" type="number" min={0} required className="w-24" />
        </Field>
        <Field label={t('common.reason')}>
          <Input name="reason" maxLength={200} />
        </Field>
        <Button type="submit">{t('common.save')}</Button>
      </form>
    </Panel>
  );
}
