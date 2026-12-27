import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FINANCE_STATUSES, reservationState, valueGap, type DealItem, type FinanceStatus } from '@nova/shared';
import { api, errorMessage } from '../core/api';
import { fmtNumber, I18n } from '../core/i18n';
import { Confirm } from './confirm';
import { localDay, PLAN_TONE } from './plan-bits';
import { ReservationEnd } from './reservation-bits';
import { Select, type SelectOption } from './select';
import { Empty, Notice, OutcomeBadge } from './ui';

@Component({
  selector: 'nv-deals-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Notice, OutcomeBadge, ReservationEnd, Select],
  template: `
    @if (!deals()) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else if (!deals()!.length) {
      <nv-empty>{{ i.t('common.noData') }}</nv-empty>
    } @else {
      @if (err()) {
        <nv-notice tone="error">{{ err() }}</nv-notice>
      }
      <div class="overflow-x-auto">
        <table class="table-std">
          <thead>
            <tr>
              <th>{{ i.t('common.client') }}</th>
              <th>{{ i.t('common.status') }}</th>
              @if (showSalesman()) {
                <th>{{ i.t('common.salesman') }}</th>
              }
              <th>{{ i.t('leads.unit') }}</th>
              <th>{{ i.t('leads.dealValue') }}</th>
              <th>{{ i.t('deals.pages') }}</th>
              <th>{{ i.t('nav.deals') }}</th>
              <th>{{ i.t('common.added') }}</th>
            </tr>
          </thead>
          <tbody>
            @for (d of deals(); track d.id) {
              <tr>
                <td class="font-semibold">{{ d.client.name }}</td>
                <td>
                  <nv-outcome [status]="d.kind" />
                  @if (reserved(d)) {
                    <nv-reservation-end class="mt-1" [dealId]="d.id" [unit]="d.unit" [expiresOn]="d.expiresOn!" [canExtend]="d.canExtend" />
                  }
                </td>
                @if (showSalesman()) {
                  <td>
                    {{ d.salesman.name }}
                    @if (d.team) {
                      <span class="block text-xs text-ink-muted">{{ d.team.name }}</span>
                    }
                  </td>
                }
                <td>
                  {{ d.unit }}
                  @if (d.project) {
                    <span class="block text-xs text-ink-muted">{{ d.project }}</span>
                  }
                  @if (d.unitReleased; as r) {
                    <span class="chip mt-1 bg-urgent-soft text-urgent" [title]="r.reason">{{ i.t('deals.released', { by: r.by, at: i.dt(r.at) }) }}</span>
                    <span class="block max-w-56 text-xs text-ink-muted [unicode-bidi:plaintext]">{{ r.reason }}</span>
                  }
                </td>
                <td class="tabular">
                  {{ num(d.value) }}
                  @if (gap(d); as g) {
                    <span class="block text-xs font-medium text-clock-ink" [title]="i.t('gap.list', { price: num(d.listPrice!) })">{{ i.t(g < 0 ? 'gap.below' : 'gap.above', { n: abs(g) }) }}</span>
                  }
                </td>
                <td>
                  <div class="flex gap-1">
                    @for (p of d.contractPages; track p.id) {
                      <button
                        type="button"
                        (click)="openPage(p.id)"
                        class="h-8 w-8 cursor-pointer rounded border border-line-strong bg-surface text-xs font-semibold text-ink hover:bg-sunken"
                        [attr.aria-label]="i.t('deals.pages') + ' ' + p.pageNo"
                      >
                        {{ p.pageNo }}
                      </button>
                    }
                  </div>
                  @for (r of d.reservations; track r.id) {
                    <div class="mt-2 text-xs text-ink-muted">{{ i.t('deals.reservedOn', { at: i.dt(r.createdAt), value: num(r.value) }) }}</div>
                    <div class="mt-1 flex gap-1">
                      @for (p of r.contractPages; track p.id) {
                        <button
                          type="button"
                          (click)="openPage(p.id)"
                          class="h-7 w-7 cursor-pointer rounded border border-line bg-surface text-xs text-ink-muted hover:bg-sunken"
                          [attr.aria-label]="i.t('deals.reservationPage', { n: p.pageNo })"
                        >
                          {{ p.pageNo }}
                        </button>
                      }
                    </div>
                  }
                  <a class="chip mt-1.5 whitespace-nowrap no-underline hover:underline" [class]="planTone[d.planStatus]" [routerLink]="['/payment-plans', d.id]">{{ i.t('plans.pick') }}: {{ i.t('plans.status.' + d.planStatus) }}</a>
                </td>
                <td>
                  @if (canSetStatus()) {
                    @for (k of [rev()]; track k) {
                      <nv-select class="min-w-40" [ariaLabel]="i.t('deals.setStatus')" [value]="d.financeStatus" [options]="statusOptions" (valueChange)="setStatus(d, $event)" />
                    }
                  } @else {
                    {{ i.t('finance.' + d.financeStatus) }}
                  }
                </td>
                <td class="text-ink-muted">{{ i.dt(d.createdAt) }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class DealsTable {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  readonly deals = input.required<DealItem[] | undefined>();
  readonly canSetStatus = input(false);
  readonly showSalesman = input(false);
  readonly changed = output<void>();
  protected readonly statusOptions: SelectOption[] = FINANCE_STATUSES.map((s) => ({ value: s, label: this.i.t('finance.' + s) }));
  protected readonly err = signal<string | null>(null);
  protected readonly num = fmtNumber;
  protected readonly abs = Math.abs;
  protected gap = (d: DealItem) => valueGap(d.value, d.listPrice);
  /** Its end still matters: a reservation Finance hasn't cancelled or collected on. */
  protected reserved = (d: DealItem) => reservationState(d, localDay()) !== null;
  protected readonly planTone = PLAN_TONE;

  async openPage(id: string) {
    try {
      const { url } = await api.attachments.url(id);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      this.err.set(errorMessage(e));
    }
  }

  /** Bumped to redraw the status pickers when a cancel is called off, so they show the saved status again. */
  protected readonly rev = signal(0);

  async setStatus(d: DealItem, status: string) {
    if (status === d.financeStatus) return;
    let reason: string | undefined;
    if (status === 'CANCELLED') {
      const why = await this.confirm.askReason({
        title: this.i.t('confirm.cancelDealTitle'),
        body: this.i.t(d.reservations.length ? 'confirm.cancelDealReserved' : 'confirm.cancelDealBody'),
        confirm: this.i.t('confirm.cancelDeal'),
        cancel: this.i.t('confirm.keepDeal'),
        reasonLabel: this.i.t('confirm.cancelDealWhy'),
        danger: true,
      });
      if (!why) {
        this.rev.update((n) => n + 1);
        return;
      }
      reason = why;
    }
    try {
      await api.deals.setStatus(d.id, status as FinanceStatus, reason);
      this.changed.emit();
    } catch (e) {
      this.err.set(errorMessage(e));
      this.rev.update((n) => n + 1);
    }
  }
}
