import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { MonthItem } from '@nova/shared';
import { api, query } from '../../core/api';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Empty, Notice],
  host: { class: 'contents' },
  template: `
    <section class="panel min-w-0 overflow-hidden">
      <p class="m-0 border-b border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('fin.monthsHint') }}</p>
      @if (error() || (q.error() && !q.data())) {
        <nv-notice tone="error" class="m-4">{{ error() || b.error(q.error()) }}</nv-notice>
      }
      @if (!q.data()) {
        @if (!q.error()) {
          <nv-empty>{{ i.t('common.loading') }}</nv-empty>
        }
      } @else {
        <div class="overflow-x-auto">
          <table class="table-std">
            <thead><tr><th>{{ i.t('fin.month') }}</th><th>{{ i.t('fin.entries') }}</th><th>{{ i.t('fin.drafts') }}</th><th>{{ i.t('common.status') }}</th><th></th></tr></thead>
            <tbody>
              @for (m of q.data(); track m.month) {
                <tr>
                  <td class="font-semibold whitespace-nowrap">{{ b.month(m.month) }}</td>
                  <td>{{ m.entries }}</td>
                  <td>{{ m.drafts || '' }}</td>
                  <td><span class="chip" [class]="m.status === 'OPEN' ? 'bg-positive-soft! text-positive!' : ''">{{ i.t(m.status === 'OPEN' ? 'fin.open' : 'fin.locked') }}</span></td>
                  <td class="h-14 text-end">
                    @if (b.canWrite() && m.canLock) {
                      <button type="button" class="btn btn-secondary btn-sm" [disabled]="busy()" (click)="lock(m)">{{ i.t('fin.lock') }}</button>
                    } @else if (b.canWrite() && m.canReopen) {
                      <button type="button" class="btn btn-ghost btn-sm" [disabled]="busy()" (click)="reopen(m)">{{ i.t('fin.reopen') }}</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class MonthsPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  protected readonly q = query(() => ['fin-months'], () => api.finance.months());
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  private async run(work: () => Promise<MonthItem[]>, done: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      this.q.set(await work());
      this.flash.show(done);
      void this.b.q.reload();
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected async lock(m: MonthItem) {
    const month = this.b.month(m.month);
    if (await this.confirm.ask({ title: this.i.t('fin.lockTitle', { month }), body: this.i.t('fin.lockBody', { month }), confirm: this.i.t('fin.lock') }))
      await this.run(() => api.finance.lockMonth(m.month), this.i.t('fin.lockedDone', { month }));
  }
  protected async reopen(m: MonthItem) {
    const month = this.b.month(m.month);
    const reason = await this.confirm.askReason({ title: this.i.t('fin.reopenTitle', { month }), body: this.i.t('fin.reopenBody'), confirm: this.i.t('fin.reopen'), reasonLabel: this.i.t('common.reason') });
    if (reason) await this.run(() => api.finance.reopenMonth(m.month, reason), this.i.t('fin.reopenedDone', { month }));
  }
}
