import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { LEAD_ACTIONS, type Dashboard, type PerformanceRow } from '@nova/shared';
import { api, query } from '../core/api';
import { fmtMoney, fmtNumber, I18n } from '../core/i18n';
import { ACTION_KEY } from '../core/keys';
import { DashboardView } from '../ui/dashboard';
import { DealsTable } from '../ui/deals-table';
import { BarList } from '../ui/lead-bits';
import { Empty, PageHeader, PanelTitle, Progress, Stat } from '../ui/ui';
import { Session } from '../core/session';

type GroupRow = PerformanceRow & { deals: Dashboard['deals']; leadsThisMonth: number };

@Component({
  imports: [DashboardView],
  host: { class: 'contents' },
  template: `<nv-dashboard scope="TEAM" [id]="id()" [title]="i.t('manage.teamTitle')" />`,
})
export class TeamPage {
  protected readonly i = inject(I18n);
  readonly id = input<string>();
}

@Component({
  imports: [DashboardView],
  host: { class: 'contents' },
  template: `<nv-dashboard scope="SALES_UNIT" [id]="id()" [title]="i.t('manage.unitTitle')" />`,
})
export class UnitPage {
  protected readonly i = inject(I18n);
  readonly id = input<string>();
}

@Component({
  imports: [DashboardView],
  host: { class: 'contents' },
  template: `<nv-dashboard scope="COMPANY" [id]="id()" [title]="i.t('manage.insightsTitle')" />`,
})
export class InsightsPage {
  protected readonly i = inject(I18n);
  readonly id = input<string>();
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Empty, PageHeader, Progress, Stat],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('manage.groupTitle')" [subtitle]="i.t('manage.companies')" />
    <section class="grid grid-cols-4 gap-4 max-lg:grid-cols-2">
      <nv-stat [label]="i.t('manage.leads')" [value]="num(sum(leads))" [hint]="i.t('common.month')" />
      <nv-stat [label]="i.t('manage.interestedToday')" [value]="sum(interested)" [of]="sum(interestedTarget)" />
      <nv-stat [label]="i.t('manage.dealsMonth')" [value]="sum(deals)" [hint]="money(sum(value)) + ' ' + i.t('common.egp')" />
      <nv-stat [label]="i.t('manage.overdueNow')" [value]="sum(overdue)" [tone]="sum(overdue) ? 'urgent' : undefined" />
    </section>
    <section class="panel overflow-hidden">
      @if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        <div class="overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('common.company') }}</th>
                <th>{{ i.t('manage.headcount') }}</th>
                <th>{{ i.t('manage.leads') }}</th>
                <th>{{ i.t('manage.interestedToday') }}</th>
                <th>{{ i.t('manage.meetingsWeek') }}</th>
                <th>{{ i.t('manage.dealsMonth') }}</th>
                <th>{{ i.t('manage.value') }}</th>
                <th>{{ i.t('manage.overdue') }}</th>
                <th>{{ i.t('manage.avgResponse') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (r of q.data(); track r.id) {
                <tr>
                  <td class="font-semibold">{{ r.name }}</td>
                  <td>{{ r.headcount }}</td>
                  <td>{{ num(r.leadsThisMonth) }}</td>
                  <td><nv-progress [value]="r.today.interested" [target]="r.target.interestedPerDay" /></td>
                  <td><nv-progress [value]="r.week.meeting" [target]="r.target.meetingsPerWeek" /></td>
                  <td>{{ r.deals.doneDeals + r.deals.reservations }}</td>
                  <td>{{ money(r.deals.value) }}</td>
                  <td [class]="r.overdue ? 'font-semibold text-urgent' : ''">{{ r.overdue }}</td>
                  <td>{{ r.avgResponseMinutes != null ? r.avgResponseMinutes + ' ' + i.t('common.min') : '—' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class GroupPage {
  protected readonly i = inject(I18n);
  protected readonly q = query(() => ['dashboard', 'group'], () => api.performance.group(), { refreshMs: 60_000 });
  protected readonly num = fmtNumber;
  protected readonly money = fmtMoney;
  protected sum(f: (r: GroupRow) => number) {
    return (this.q.data() ?? []).reduce((s, r) => s + f(r), 0);
  }
  protected readonly leads = (r: GroupRow) => r.leadsThisMonth;
  protected readonly interested = (r: GroupRow) => r.today.interested;
  protected readonly interestedTarget = (r: GroupRow) => r.target.interestedPerDay;
  protected readonly deals = (r: GroupRow) => r.deals.doneDeals + r.deals.reservations;
  protected readonly value = (r: GroupRow) => r.deals.value;
  protected readonly overdue = (r: GroupRow) => r.overdue;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BarList, PageHeader, PanelTitle, Stat],
  host: { class: 'contents' },
  template: `
    @if (q.data(); as p) {
      <nv-page-header [title]="i.t('perf.title')" [subtitle]="i.t('perf.subtitle')" />
      <section class="grid grid-cols-4 gap-4 max-lg:grid-cols-2">
        <nv-stat
          [label]="i.t('leads.interestedToday')"
          [value]="p.today.interested"
          [of]="p.target.interestedPerDay"
          [progress]="p.today.interested / max1(p.target.interestedPerDay)"
          [tone]="p.today.interested >= p.target.interestedPerDay ? 'positive' : undefined"
          [hint]="i.t('perf.perDay', { n: p.target.interestedPerDay })"
        />
        <nv-stat
          [label]="i.t('leads.meetingsWeek')"
          [value]="p.week.meeting"
          [of]="p.target.meetingsPerWeek"
          [progress]="p.week.meeting / max1(p.target.meetingsPerWeek)"
          [tone]="p.week.meeting >= p.target.meetingsPerWeek ? 'positive' : undefined"
          [hint]="i.t('perf.perWeek', { n: p.target.meetingsPerWeek })"
        />
        <nv-stat [label]="i.t('perf.deals')" [value]="p.month.doneDeal" [hint]="i.t('perf.reservations') + ': ' + p.month.reservation" />
        <nv-stat
          [label]="i.t('perf.rank')"
          [value]="p.teamRank ?? '—'"
          [of]="p.teamSize || undefined"
          [hint]="p.avgResponseMinutes != null ? i.t('perf.avgResponse') + ': ' + p.avgResponseMinutes + ' ' + i.t('common.min') : null"
        />
      </section>
      <section class="panel">
        <nv-panel-title>{{ i.t('perf.breakdown') }}</nv-panel-title>
        <div class="p-5"><nv-bar-list [items]="breakdown()" /></div>
      </section>
    } @else {
      <nv-page-header [title]="i.t('perf.title')" [subtitle]="i.t('common.loading')" />
    }
  `,
})
export class PerformancePage {
  protected readonly i = inject(I18n);
  protected readonly q = query(() => ['perf', 'me'], () => api.performance.me());
  protected readonly breakdown = computed(() => {
    const p = this.q.data();
    return p ? LEAD_ACTIONS.map((a) => ({ label: this.i.t(`actions.${a}`), value: p.month[ACTION_KEY[a]] })) : [];
  });
  protected max1 = (n: number) => Math.max(1, n);
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DealsTable, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('myDeals.title')" [subtitle]="i.t('myDeals.subtitle')" />
    <section class="panel overflow-hidden"><nv-deals-table [deals]="q.data()" /></section>
  `,
})
export class MyDealsPage {
  protected readonly i = inject(I18n);
  protected readonly q = query(() => ['deals', 'mine'], () => api.deals.list({ mine: true }));
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DealsTable, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('deals.title')" [subtitle]="i.t('deals.subtitle')" />
    <section class="panel overflow-hidden">
      <nv-deals-table [deals]="q.data()" [showSalesman]="true" [canSetStatus]="s.has('FINANCE', 'GM', 'CEO')" (changed)="q.reload()" />
    </section>
  `,
})
export class DealsPage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  protected readonly q = query(() => ['deals', 'all'], () => api.deals.list());
}
