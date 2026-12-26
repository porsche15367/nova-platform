import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtEgp, fmtMonth, type PayrollMonthItem } from '@nova/shared';
import { api, query } from '../../core/api';
import { hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { payrollStatus } from '../../core/payroll';
import { Session } from '../../core/session';
import { Empty, Notice, PageHeader, PanelTitle } from '../../ui/ui';
import { AdvancesPanel } from './advances-panel';

/** Every month of salaries, and the advances that wait for someone. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AdvancesPanel, Empty, Notice, PageHeader, PanelTitle],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('hr.payroll.title')" [subtitle]="i.t('hr.payroll.subtitle')">
      @if (prepares() && q.data()?.length) {
        <a class="btn btn-secondary" routerLink="/payroll/setup">{{ i.t('hr.payroll.setup') }}</a>
      }
    </nv-page-header>
    @if (q.data(); as list) {
      @if (list.length) {
        <section class="panel">
          <nv-panel-title>{{ i.t('hr.payroll.month') }}</nv-panel-title>
          <ul class="m-0 list-none p-0">
            @for (m of list; track m.month) {
              <li class="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line px-5 py-3 last:border-b-0">
                <a class="link min-w-0 flex-[1_1_180px] font-semibold" [routerLink]="['/payroll', m.month]">{{ month(m.month) }}</a>
                <span class="chip" [class]="status(m).chip">{{ status(m).text }}</span>
                <span class="tabular min-w-40 text-end max-sm:min-w-0">@if (m.people) {<bdi dir="ltr">{{ egp(m.net) }}</bdi> <span class="text-[13px] text-ink-muted">· {{ i.t('hr.payroll.people', { n: m.people }) }}</span>}</span>
              </li>
            }
          </ul>
        </section>
        @if (prepares()) {
          <nv-advances-panel />
        }
      } @else {
        <section class="panel flex flex-col items-start gap-4 p-5">
          <p class="m-0">{{ i.t('hr.payroll.setupFirst') }}</p>
          @if (prepares()) {
            <a class="btn btn-primary" routerLink="/payroll/setup">{{ i.t('hr.payroll.setUp') }}</a>
          }
        </section>
      }
    } @else if (q.error()) {
      <nv-notice tone="error">{{ message(q.error()) }}</nv-notice>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class PayrollPage {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  protected readonly prepares = computed(() => this.s.has('CEO', 'HR', 'FINANCE'));
  protected readonly q = query(() => ['payrolls'], () => api.hr.payrolls());
  protected readonly egp = fmtEgp;
  protected readonly month = (m: string) => fmtMonth(m, this.i.locale);
  protected readonly status = (m: PayrollMonthItem) => payrollStatus(this.i, m);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
}
