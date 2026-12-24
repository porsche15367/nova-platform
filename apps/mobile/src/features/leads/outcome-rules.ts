import { DEAL_ACTIONS, type DealPlanChoice, type LeadAction, type PropertyItem } from '@nova/shared';
import type { I18n } from '@/lib/i18n';
import type { Page } from './contract-pages';

/** key: a plan's id, 'same' as the reservation, 'other' for a different one in the contract, '' when not picked. */
export interface PlanPick {
  key: string;
  note: string;
}

/** What the server is told about the plan. Nothing means the reservation's plan, or that Operations adds it. */
export function planChoice(plan: PlanPick | undefined, contractDate: Date): DealPlanChoice | null {
  if (!plan?.key || plan.key === 'same') return null;
  if (plan.key === 'other') return { note: plan.note.trim() };
  return { planId: plan.key, contractDate: contractDate.toLocaleDateString('en-CA') };
}

/** Why Save is off, in words, or null when the outcome can be saved. Same rules as the web form. */
export function missingReason(
  i: I18n,
  f: {
    action: LeadAction | null;
    at: Date | null;
    unit: PropertyItem | null;
    value: number;
    pages: Page[];
    /** The plan picked for the unit, when its project has any to pick from. */
    plan?: PlanPick;
  },
): string | null {
  if (!f.action) return i.t('leads.needOutcome');
  if (f.action === 'CALL_BACK' && !f.at) return i.t('leads.needDateTime');
  if (DEAL_ACTIONS.includes(f.action)) {
    if (!f.unit) return i.t('leads.needUnit');
    if (!(f.value > 0)) return i.t('leads.needValue');
    if (f.plan && !f.plan.key) return i.t('plans.needPick');
    if (f.plan?.key === 'other' && !f.plan.note.trim()) return i.t('plans.needNote');
    const gaps = f.pages.flatMap((p, k) => (p ? [] : [k + 1]));
    if (gaps.length === 1) return i.t('leads.needPage', { n: gaps[0]! });
    if (gaps.length === 2) return i.t('leads.needPages2', { a: gaps[0]!, b: gaps[1]! });
    if (gaps.length > 2)
      return i.t('leads.needPagesN', { list: gaps.slice(0, -1).join(', '), last: gaps[gaps.length - 1]! });
  }
  return null;
}

/** Digits only (Arabic digits read as Western), for the deal value. */
export const digits = (v: string) =>
  Number(v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '') || 0);
export const grouped = (n: number) => (n ? n.toLocaleString('en-US') : '');
