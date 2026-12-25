import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { LEAD_ACTIONS, type GroupCompany } from '@nova/shared';
import { api, ApiError, query } from '../core/api';
import { Pager } from '../ui/paging';
import { fmtMoney, fmtNumber, I18n } from '../core/i18n';
import { ACTION_KEY } from '../core/keys';
import { CampaignInsightsPanel } from '../ui/campaign-insights';
import { DashboardView } from '../ui/dashboard';
import { DealsTable } from '../ui/deals-table';
import { BarList } from '../ui/lead-bits';
import { Empty, PageHeader, PanelTitle, Progress, Stat } from '../ui/ui';
import { Session } from '../core/session';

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
  imports: [CampaignInsightsPanel, DashboardView],
  host: { class: 'contents' },
  template: `<nv-dashboard scope="COMPANY" [id]="id()" [title]="i.t('manage.insightsTitle')" /><nv-campaign-insights />`,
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
                <th>{{ i.t('campaigns.insights.best') }}</th>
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
                  <td class="min-w-40">
                    @if (r.bestCampaign; as b) {
                      <bdi>{{ b.name }}</bdi>
                      <span class="block text-xs text-ink-muted">{{ b.doneDeals === 1 ? i.t('campaigns.insights.bestOne') : i.t('campaigns.insights.bestHint', { n: b.doneDeals }) }}</span>
                    } @else {
                      —
                    }
                  </td>
                  <td [class]="r.overdue ? 'font-semibold text-urgent' : ''">{{ r.overdue }}</td>
                  <td>{{ r.avgResponseMinutes != null ? i.dur(r.avgResponseMinutes) : '—' }}</td>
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
  protected sum(f: (r: GroupCompany) => number) {
    return (this.q.data() ?? []).reduce((s, r) => s + f(r), 0);
  }
  protected readonly leads = (r: GroupCompany) => r.leadsThisMonth;
  protected readonly interested = (r: GroupCompany) => r.today.interested;
  protected readonly interestedTarget = (r: GroupCompany) => r.target.interestedPerDay;
  protected readonly deals = (r: GroupCompany) => r.deals.doneDeals + r.deals.reservations;
  protected readonly value = (r: GroupCompany) => r.deals.value;
  protected readonly overdue = (r: GroupCompany) => r.overdue;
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
          [hint]="p.avgResponseMinutes != null ? i.t('perf.avgResponse') + ': ' + i.dur(p.avgResponseMinutes) : null"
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

/**
 * Deals and Finance use numbered pages (the one offset list): the page is in the URL, the set is frozen at the
 * first page's asOf so page 3 stays page 3, the total is counted once per refresh, and deals added since show as
 * "N new, refresh". Call in an injection context.
 */
function dealPages(scope: 'mine' | 'all') {
  const router = inject(Router);
  const route = inject(ActivatedRoute);
  const params = toSignal(route.queryParamMap, { initialValue: route.snapshot.queryParamMap });
  const page = computed(() => Math.max(1, Math.floor(Number(params().get('page'))) || 1));
  const epoch = signal(0);
  let asOf: string | undefined;
  let total: number | null = null;
  const q = query(
    () => ['deals', scope, page(), epoch()],
    async () => {
      const r = await api.deals.list({ mine: scope === 'mine' || undefined, page: page(), asOf, total: total === null || undefined });
      asOf = r.asOf;
      if (r.total !== null) total = r.total;
      return { ...r, total };
    },
  );
  const pages = computed(() => {
    const d = q.data();
    return d?.total != null ? Math.max(1, Math.ceil(d.total / d.limit)) : null;
  });
  const go = (n: number, replaceUrl = false) =>
    void router.navigate([], { relativeTo: route, queryParams: { page: n > 1 ? n : null }, queryParamsHandling: 'merge', replaceUrl });
  // A page past the end (an old link, or deals removed): go to the last page instead of an empty table.
  effect(() => {
    const last = pages();
    if (last != null && page() > last) untracked(() => go(last, true));
  });
  return {
    q,
    page,
    pages,
    hasNext: computed(() => {
      const d = q.data();
      return !!d && (pages() != null ? page() < pages()! : d.items.length === d.limit);
    }),
    tooFar: computed(() => {
      const e = q.error();
      return e instanceof ApiError && e.status === 400 && /narrow|PAGE_TOO_FAR/i.test(`${e.message} ${JSON.stringify(e.body ?? '')}`);
    }),
    go,
    /** Show what came in since asOf: a fresh count from the first page. */
    refresh() {
      asOf = undefined;
      total = null;
      epoch.update((n) => n + 1);
      go(1);
    },
  };
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DealsTable, Empty, PageHeader, Pager],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('myDeals.title')" [subtitle]="i.t('myDeals.subtitle')" />
    <section class="panel overflow-hidden">  @let d = p.q.data();
  @if (d?.newer) {
    <div class="flex justify-center border-b border-line p-2">
      <button type="button" class="btn btn-secondary btn-sm" (click)="p.refresh()">{{ i.t('paging.newer', { n: d!.newer >= 100 ? '99+' : d!.newer }) }}</button>
    </div>
  }
  @if (p.tooFar()) {
    <nv-empty>{{ i.t('paging.tooFar') }}</nv-empty>
  } @else {
    <nv-deals-table [deals]="d?.items" />
  }
  @if (p.page() > 1 || p.hasNext()) {
    <nv-pager class="border-t border-line" [page]="p.page()" [pages]="p.pages()" [hasNext]="p.hasNext()" [loading]="p.q.loading()" (go)="p.go($event)" />
  }
</section>
  `,
})
export class MyDealsPage {
  protected readonly i = inject(I18n);
  protected readonly p = dealPages('mine');
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DealsTable, Empty, PageHeader, Pager],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('deals.title')" [subtitle]="i.t('deals.subtitle')" />
    <section class="panel overflow-hidden">
        @let d = p.q.data();
  @if (d?.newer) {
    <div class="flex justify-center border-b border-line p-2">
      <button type="button" class="btn btn-secondary btn-sm" (click)="p.refresh()">{{ i.t('paging.newer', { n: d!.newer >= 100 ? '99+' : d!.newer }) }}</button>
    </div>
  }
  @if (p.tooFar()) {
    <nv-empty>{{ i.t('paging.tooFar') }}</nv-empty>
  } @else {
    <nv-deals-table [deals]="d?.items" [showSalesman]="true" [canSetStatus]="s.has('FINANCE', 'GM', 'CEO')" (changed)="p.q.reload()" />
  }
  @if (p.page() > 1 || p.hasNext()) {
    <nv-pager class="border-t border-line" [page]="p.page()" [pages]="p.pages()" [hasNext]="p.hasNext()" [loading]="p.q.loading()" (go)="p.go($event)" />
  }

    </section>
  `,
})
export class DealsPage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  protected readonly p = dealPages('all');
}
