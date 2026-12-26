import { inject, Injectable } from '@angular/core';
import { fmtEgp, type PaymentItem, type PaymentStatus } from '@nova/shared';
import { api, QueryRegistry } from '../../core/api';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import type { Books } from './books';

export const PAY_TONE: Record<PaymentStatus, string> = {
  PENDING: 'bg-clock-soft! text-clock-ink!',
  APPROVED: 'bg-action-soft! text-action!',
  REJECTED: 'bg-urgent-soft! text-urgent!',
  PAID: 'bg-positive-soft! text-positive!',
  CANCELLED: '',
};

/** Approving and rejecting, the same from the list and from one payment. */
@Injectable({ providedIn: 'root' })
export class Decide {
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);

  /** Asks, then decides exactly the versions on screen. False when the person backed out. */
  async ask(b: Books, items: PaymentItem[], decision: 'APPROVED' | 'REJECTED'): Promise<boolean> {
    if (!items.length) return false;
    const { t } = b.i;
    const amount = fmtEgp(items.reduce((n, p) => n + p.amount, 0));
    const one = items.length === 1;
    let reason: string | undefined;
    if (decision === 'APPROVED') {
      const title = one ? t('fin.approveOne', { amount, payee: b.text(items[0].payee) }) : t('fin.approveTitle', { n: items.length, amount });
      if (!(await this.confirm.ask({ title, body: t('fin.approveBody'), confirm: t('fin.approve') }))) return false;
    } else {
      const r = await this.confirm.askReason({ title: one ? t('fin.rejectTitle') : t('fin.rejectMany', { n: items.length }), confirm: t('fin.reject'), reasonLabel: t('fin.rejectReason'), danger: true });
      if (!r) return false;
      reason = r;
    }
    await api.finance.decidePayments({ items: items.map((p) => ({ id: p.id, version: p.version })), decision, reason });
    this.registry.invalidate('fin-payments', 'fin-payment', 'fin-approver');
    this.flash.show(t(decision === 'APPROVED' ? 'fin.approvedDone' : 'fin.rejectedDone'));
    return true;
  }
}
