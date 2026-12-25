import type { Agenda, LeadSummary } from '@nova/shared';
import type { I18n } from '@/lib/i18n';

export type AgendaItem =
  | { kind: 'head'; key: string; text: string; hint?: string; late?: boolean }
  | { kind: 'note'; key: string; text: string }
  | { kind: 'lead'; key: string; lead: LeadSummary; late: boolean };

/** The day as one list: what is late first, then the rest in the order it comes, saying so when it was cut short. */
export function agendaItems(i: I18n, a: Agenda): AgendaItem[] {
  const rows = (list: LeadSummary[], late: boolean): AgendaItem[] =>
    list.map((lead) => ({ kind: 'lead', key: lead.id, lead, late }));
  const cut = (key: string, n: number, total: number): AgendaItem[] =>
    total > n ? [{ kind: 'note', key, text: i.t('agenda.capped', { n, total }) }] : [];
  const out: AgendaItem[] = [];
  if (a.late.length) {
    out.push({
      kind: 'head',
      key: 'late',
      text: `${i.t('agenda.late')} · ${a.lateTotal}`,
      hint: i.t('agenda.lateHint'),
      late: true,
    });
    out.push(...rows(a.late, true), ...cut('late-cut', a.late.length, a.lateTotal));
    if (a.items.length)
      out.push({ kind: 'head', key: 'next', text: `${i.t('agenda.planned')} · ${a.total}` });
  }
  if (a.items.length) out.push(...rows(a.items, false), ...cut('cut', a.items.length, a.total));
  else
    out.push({
      kind: 'note',
      key: 'empty',
      text: i.t(a.late.length ? 'agenda.empty' : a.day === a.today ? 'agenda.free' : 'agenda.emptyDay'),
    });
  return out;
}
