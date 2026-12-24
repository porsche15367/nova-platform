import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtEgp, type ExpectedBucket, type ExpectedRow } from '@nova/shared';
import { api, query } from '../../core/api';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';
import { partWhen } from './commissions';

/** The most deals the server lists for one month. */
const LISTED = 200;

/** When commission should reach Nova, month by month. Each month opens to the deals behind it. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, Notice, Select],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/commissions" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">{{ i.t('fin.com.exp.title') }}</h2>
    </div>
    <p class="m-0 text-ink-muted">{{ i.t('fin.com.exp.hint') }}</p>
    @if (sum.data()?.missing; as n) {
      <nv-notice tone="warn">{{ i.t('fin.com.exp.missing', { n }) }}</nv-notice>
    }
    <div class="flex flex-wrap gap-3">
      <nv-select class="w-60 max-sm:w-full" [ariaLabel]="i.t('fin.com.developer')" [options]="developers()" [value]="developer()" (valueChange)="developer.set($event)" />
      <nv-select class="w-60 max-sm:w-full" [ariaLabel]="i.t('fin.com.project')" [options]="projects()" [value]="project()" (valueChange)="project.set($event)" />
      <nv-select class="w-60 max-sm:w-full" [ariaLabel]="i.t('fin.com.exp.team')" [options]="teams()" [value]="team()" (valueChange)="team.set($event)" />
    </div>
    <section class="panel min-w-0 overflow-hidden">
      @if (q.error() && !q.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(q.error()) }}</nv-notice>
      } @else if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!q.data()!.buckets.length) {
        <nv-empty>{{ i.t('fin.com.exp.none') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (m of buckets(); track m.bucket) {
            <li class="border-b border-line">
              <button type="button" class="flex w-full cursor-pointer flex-wrap items-start gap-x-6 gap-y-1 border-0 bg-transparent px-5 py-3 text-start text-ink hover:bg-sunken/50" [attr.aria-expanded]="open() === m.bucket" (click)="open.set(open() === m.bucket ? '' : m.bucket)">
                <span class="flex min-w-0 flex-[1_1_200px] items-center gap-2 font-semibold" [class.text-urgent]="m.bucket === 'LATE'"><nv-icon name="chevron" [size]="18" [class.rotate-180]="open() === m.bucket" />{{ name(m) }}</span>
                <span class="flex flex-col items-end gap-1 max-sm:items-start">
                  <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(m.expected) }}</bdi></span>
                  @if (m.owed) {
                    <span class="tabular text-[13px] text-ink-muted">{{ i.t('fin.com.exp.owed') }}: <bdi dir="ltr">{{ egp(m.owed) }}</bdi></span>
                  }
                  @if (m.unchecked) {
                    <span class="tabular text-[13px] text-clock-ink">{{ i.t('fin.com.exp.unchecked') }}: <bdi dir="ltr">{{ egp(m.unchecked) }}</bdi></span>
                  }
                </span>
              </button>
              @if (open() === m.bucket) {
                @if (parts.error() && !parts.data()) {
                  <nv-notice tone="error" class="mx-5 mb-4">{{ b.error(parts.error()) }}</nv-notice>
                } @else if (!parts.data()) {
                  <p class="m-0 px-5 pb-4 text-ink-muted">{{ i.t('common.loading') }}</p>
                }
                <ul class="m-0 list-none bg-sunken/50 p-0">
                  @for (r of parts.data(); track r.part.id) {
                    <li class="border-t border-line">
                      <a class="flex flex-wrap items-start gap-x-6 gap-y-1 px-5 py-3 text-ink no-underline hover:bg-sunken" [routerLink]="['/accounting/commissions/deals', r.dealId]">
                        <span class="min-w-0 flex-[1_1_240px]">
                          <span class="block font-medium"><bdi>{{ r.developer ?? i.t('fin.com.noDeveloper') }}</bdi></span>
                          <span class="block text-[13px] text-ink-muted"><bdi>{{ r.unit }}</bdi>@if (r.project) { · <bdi>{{ r.project }}</bdi> } · <bdi>{{ r.clientName }}</bdi></span>
                          <span class="block text-[13px]">{{ why(r) }}</span>
                        </span>
                        <span class="flex flex-col items-end gap-1 max-sm:items-start">
                          <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(r.part.left) }}</bdi></span>
                          @if (r.day) {
                            <span class="text-[13px] text-ink-muted">{{ i.t(m.bucket === 'LATE' ? 'fin.com.exp.wasOn' : 'fin.com.exp.on', { day: b.day(r.day) }) }}</span>
                          }
                          @if (r.unchecked && r.day) {
                            <span class="chip bg-clock-soft text-clock-ink">{{ i.t('fin.com.exp.uncheckedPlan') }}</span>
                          }
                        </span>
                      </a>
                    </li>
                  }
                </ul>
                @if (m.parts > listed) {
                  <p class="m-0 border-t border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('fin.com.exp.first', { n: listed }) }}</p>
                }
              }
            </li>
          }
          <li class="flex justify-between gap-6 px-5 py-3 font-semibold"><span>{{ i.t('fin.com.exp.total') }}</span><span class="tabular"><bdi dir="ltr">{{ egp(total()) }}</bdi></span></li>
        </ul>
      }
    </section>
  `,
})
export class CommissionExpectedPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  protected readonly egp = fmtEgp;
  protected readonly listed = LISTED;
  protected readonly developer = signal('');
  protected readonly project = signal('');
  protected readonly team = signal('');
  protected readonly open = signal('');
  private readonly filter = computed(() => ({ developer: this.developer() || undefined, project: this.project() || undefined, teamId: this.team() || undefined }));
  protected readonly sum = query(() => ['fin-com-summary'], () => api.finance.commissionSummary());
  protected readonly q = query(() => ['fin-com-expected', this.developer(), this.project(), this.team()], () => api.finance.expectedCommission(this.filter()));
  protected readonly parts = query(() => (this.open() ? ['fin-com-expected', 'parts', this.open(), this.developer(), this.project(), this.team()] : null), () => api.finance.expectedParts(this.open(), this.filter()));
  /** Late first, then the months, then what no plan dates. */
  protected readonly buckets = computed(() => {
    const at = (m: ExpectedBucket) => (m.bucket === 'LATE' ? '0' : m.bucket === 'NO_PLAN' ? '9999-99' : m.bucket);
    return [...(this.q.data()?.buckets ?? [])].sort((x, y) => at(x).localeCompare(at(y)));
  });
  protected readonly total = computed(() => this.buckets().reduce((n, m) => n + m.expected, 0));
  protected readonly developers = computed(() => this.choices('fin.com.exp.allDevelopers', this.q.data()?.developers));
  protected readonly projects = computed(() => this.choices('fin.com.exp.allProjects', this.q.data()?.projects));
  protected readonly teams = computed<SelectOption[]>(() => [{ value: '', label: this.i.t('fin.com.exp.allTeams') }, ...(this.q.data()?.teams ?? []).map((t) => ({ value: t.id, label: t.name }))]);

  private choices(all: string, names: string[] = []): SelectOption[] {
    return [{ value: '', label: this.i.t(all) }, ...names.map((n) => ({ value: n, label: n }))];
  }
  protected name = (m: ExpectedBucket) => (m.bucket === 'LATE' || m.bucket === 'NO_PLAN' ? this.i.t('fin.com.exp.' + m.bucket) : this.b.month(m.bucket));
  protected why(r: ExpectedRow): string {
    const p = r.part;
    if (p.state === 'EARNED') return this.i.t('fin.com.due', { day: this.b.day(p.dueDate!) });
    if (p.state === 'READY') return this.i.t('fin.com.reachedNow');
    const when = partWhen(this.b, p.clientPercent);
    return r.clientDue ? `${when} · ${this.i.t('fin.com.exp.client', { day: this.b.day(r.clientDue) })}` : when;
  }
}
