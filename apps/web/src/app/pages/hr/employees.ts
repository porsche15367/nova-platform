import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { EMPLOYEE_VIEWS, type EmployeeInput, type EmployeeItem, type EmployeeView } from '@nova/shared';
import { api, debounced, pagedQuery, query } from '../../core/api';
import { dayOf, hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Session } from '../../core/session';
import { Flash } from '../../ui/flash';
import { LoadMore } from '../../ui/paging';
import { Empty, Notice, PageHeader, PanelTitle } from '../../ui/ui';
import { EmployeeForm } from './employee-form';

/** Everyone who works in the company. For the CEO it opens on salaries to approve when there are any. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, EmployeeForm, LoadMore, Notice, PageHeader, PanelTitle],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('hr.title')" [subtitle]="i.t('hr.subtitle', { company: s.companyName() })">
      <button type="button" class="btn btn-primary" (click)="adding.set(true)">{{ i.t('hr.add') }}</button>
    </nv-page-header>
    @if (adding()) {
      <section class="panel" animate.enter="nv-enter">
        <nv-panel-title>{{ i.t('hr.newTitle') }}</nv-panel-title>
        <p class="m-0 px-5 pt-4 text-ink-muted">{{ i.t('hr.newHint') }}</p>
        <nv-employee-form [save]="create" (closed)="adding.set(false)" />
      </section>
    }
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <div class="flex flex-wrap gap-2" role="group" [attr.aria-label]="i.t('hr.which')">
          @for (v of views; track v) {
            <button type="button" class="btn btn-sm" [class]="view() === v ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="view() === v" (click)="picked.set(v)">
              {{ i.t('hr.view.' + v) }} @if (counts.data(); as c) {<span class="tabular opacity-80">{{ c[v] }}</span>}
            </button>
          }
        </div>
        <input class="input w-72 max-sm:w-full" type="search" [placeholder]="i.t('hr.search')" [attr.aria-label]="i.t('hr.search')" [(ngModel)]="q" />
      </div>
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ error(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t(qd().trim() ? 'hr.noMatch' : 'hr.none.' + view()) }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (e of list.data(); track e.id) {
            <li class="border-b border-line last:border-b-0 hover:bg-sunken/50">
              <a class="flex flex-wrap items-start gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline" [routerLink]="['/employees', e.id]">
                <span class="min-w-0 flex-[1_1_240px]">
                  <span class="block font-semibold"><bdi>{{ name(e) }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted">{{ i.t('hr.number', { n: e.number }) }}@if (e.jobTitle) { · <bdi>{{ e.jobTitle }}</bdi>}</span>
                </span>
                <span class="min-w-0 flex-[1_1_200px] text-[13px] text-ink-muted">
                  @for (p of e.places; track $index) {
                    <span class="block">{{ i.t('roles.' + p.role) }} · <bdi>{{ p.unit }}</bdi></span>
                  } @empty {
                    <span>{{ e.leftOn ? i.t('hr.leftOn', { day: day(e.leftOn) }) : i.t(e.userId ? 'hr.notPlaced' : 'hr.noLogin') }}</span>
                  }
                </span>
                <span class="flex flex-[1_1_220px] flex-col items-end gap-1 text-end max-sm:items-start max-sm:text-start">
                  @if (e.salaryWaiting) {
                    <span class="chip bg-clock-soft! text-clock-ink!">{{ i.t('hr.waiting') }}</span>
                  }
                  @if (view() === 'INCOMPLETE') {
                    <span class="text-[13px] text-clock-ink">{{ i.t('hr.missing', { list: gaps(e) }) }}</span>
                  } @else if (e.startDate && !e.leftOn) {
                    <span class="text-[13px] text-ink-muted">{{ i.t('hr.since', { day: day(e.startDate) }) }}</span>
                  }
                </span>
              </a>
            </li>
          }
        </ul>
        <nv-load-more class="border-t border-line empty:hidden" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
  `,
})
export class EmployeesPage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly router = inject(Router);
  private readonly flash = inject(Flash);
  protected readonly views = EMPLOYEE_VIEWS;
  protected readonly adding = signal(false);
  protected readonly q = signal('');
  protected readonly qd = debounced(this.q);
  protected readonly counts = query(() => ['employee-counts'], () => api.hr.counts());
  protected readonly picked = signal<EmployeeView | null>(null);
  protected readonly view = computed<EmployeeView>(() => this.picked() ?? (this.s.has('CEO') && this.counts.data()?.SALARY ? 'SALARY' : 'WORKING'));
  protected readonly list = pagedQuery(
    () => (this.counts.data() || this.counts.error() ? ['employees', this.view(), this.qd().trim()] : null),
    (_k, cursor) => api.hr.employees({ view: this.view(), q: this.qd().trim() || undefined, cursor }),
  );
  protected error = (e: unknown) => hrMessage(this.i, e);
  protected day = (d: string) => dayOf(this.i, d);
  protected name = (e: EmployeeItem) => (this.i.locale === 'ar' && e.nameAr ? e.nameAr : e.name);
  protected gaps = (e: EmployeeItem) => e.gaps.map((g) => this.i.t(`hr.gap.${g}`)).join(this.i.locale === 'ar' ? '، ' : ', ');

  protected readonly create = async (b: Partial<EmployeeInput>) => {
    const { id } = await api.hr.addEmployee({ name: '', ...b });
    this.flash.show(this.i.t('hr.created'));
    await this.router.navigate(['/employees', id]);
  };
}
