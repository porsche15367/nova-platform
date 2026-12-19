import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FINANCE_STATUSES, type DealItem, type FinanceStatus } from '@nova/shared';
import { api, errorMessage } from '../core/api';
import { fmtNumber, I18n } from '../core/i18n';
import { Empty, Notice, OutcomeBadge } from './ui';

@Component({
  selector: 'nv-deals-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Empty, Notice, OutcomeBadge],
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
                <td><nv-outcome [status]="d.kind" /></td>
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
                </td>
                <td class="tabular">{{ num(d.value) }}</td>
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
                </td>
                <td>
                  @if (canSetStatus()) {
                    <select class="input" [attr.aria-label]="i.t('deals.setStatus')" [value]="d.financeStatus" (change)="setStatus(d.id, $event)">
                      @for (s of statuses; track s) {
                        <option [value]="s" [selected]="s === d.financeStatus">{{ i.t('finance.' + s) }}</option>
                      }
                    </select>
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
  readonly deals = input.required<DealItem[] | undefined>();
  readonly canSetStatus = input(false);
  readonly showSalesman = input(false);
  readonly changed = output<void>();
  protected readonly statuses = FINANCE_STATUSES;
  protected readonly err = signal<string | null>(null);
  protected readonly num = fmtNumber;

  async openPage(id: string) {
    try {
      const { url } = await api.attachments.url(id);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      this.err.set(errorMessage(e));
    }
  }

  async setStatus(id: string, ev: Event) {
    try {
      await api.deals.setStatus(id, (ev.target as HTMLSelectElement).value as FinanceStatus);
      this.changed.emit();
    } catch (e) {
      this.err.set(errorMessage(e));
    }
  }
}
