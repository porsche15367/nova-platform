import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LEAD_STATUSES, type LeadStage } from '@nova/shared';
import { api, pagedQuery, query } from '../core/api';
import { LoadMore } from './paging';
import { fmtMoney, fmtNumber, I18n } from '../core/i18n';
import { Session } from '../core/session';
import { BarList, LeadText, ResponseClock } from './lead-bits';
import { MoveLead } from './move-lead';
import { LeadMoveAccess, MoveLeadDialog } from './move-lead-dialog';
import { Empty, PageHeader, PanelTitle, Progress, Stat } from './ui';

type Scope = 'TEAM' | 'SALES_UNIT' | 'COMPANY';
const DRILL: Record<string, string | null> = { SALESMAN: null, TEAM: '/team', SALES_UNIT: '/unit', COMPANY: null };

/** Leads waiting for this manager to pass them down. */
@Component({
  selector: 'nv-to-assign',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, LoadMore, PanelTitle, ResponseClock, MoveLead],
  template: `
    <section class="panel overflow-hidden">
      <nv-panel-title>{{ i.t('manage.toAssign') }}<span aside class="text-[13px] text-ink-muted">{{ q.data()?.length ?? 0 }}{{ q.hasMore() ? '+' : '' }}</span></nv-panel-title>
      @if (!q.data()?.length) {
        <nv-empty>{{ i.t('common.noData') }}</nv-empty>
      } @else {
        <div class="overflow-x-auto">
          <table class="table-std">
            <tbody>
              @for (l of q.data(); track l.id) {
                <tr>
                  <td>
                    <a [routerLink]="['/lead', l.id]" class="font-semibold text-ink">{{ l.client.name }}</a>
                    <span class="block text-[13px] text-ink-muted">{{ txt.want(l) }} · {{ txt.source(l) }}</span>
                  </td>
                  <td>
                    @if (l.clockDeadline) {
                      <nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" />
                    }
                  </td>
                  <td><nv-move-lead [leadId]="l.id" mode="assign" [compact]="true" /></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <nv-load-more class="border-t border-line" [shown]="q.data()!.length" [hasMore]="q.hasMore()" [loading]="q.loadingMore()" (more)="q.loadMore()" />
      }
    </section>
  `,
})
export class ToAssign {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  readonly stage = input.required<LeadStage>();
  protected readonly q = pagedQuery(
    () => ['leads', 'mine', this.stage()],
    (_k, cursor) => api.leads.list({ view: 'mine', stage: this.stage(), cursor }),
    { refreshMs: 30_000 },
  );
}

/** Team leader, sales manager and GM dashboards share one layout: each layer sees the people it manages. */
@Component({
  selector: 'nv-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BarList, Empty, PageHeader, PanelTitle, Progress, ResponseClock, Stat, ToAssign],
  host: { class: 'contents' },
  template: `
    @if (q.error() && !q.data()) {
      <nv-page-header [title]="title()" [subtitle]="i.t('common.error')" />
    } @else if (!q.data()) {
      <nv-page-header [title]="title()" [subtitle]="i.t('common.loading')" />
    } @else {
      @let d = q.data()!;
      @let tot = d.totals;
      <nv-page-header [title]="d.scope.name" [subtitle]="title()" />
      <section class="grid grid-cols-4 gap-4 max-lg:grid-cols-2">
        <nv-stat
          [label]="i.t('manage.interestedToday')"
          [value]="tot.today.interested"
          [of]="tot.target.interestedPerDay"
          [progress]="tot.today.interested / max1(tot.target.interestedPerDay)"
          [tone]="tot.today.interested >= tot.target.interestedPerDay ? 'positive' : undefined"
        />
        <nv-stat
          [label]="i.t('manage.meetingsWeek')"
          [value]="tot.week.meeting"
          [of]="tot.target.meetingsPerWeek"
          [progress]="tot.week.meeting / max1(tot.target.meetingsPerWeek)"
          [tone]="tot.week.meeting >= tot.target.meetingsPerWeek ? 'positive' : undefined"
        />
        <nv-stat
          [label]="i.t('manage.dealsMonth')"
          [value]="d.deals.doneDeals + d.deals.reservations"
          [hint]="i.t('actions.DONE_DEAL') + ' ' + d.deals.doneDeals + ' · ' + i.t('actions.RESERVATION') + ' ' + d.deals.reservations + ' · ' + money(d.deals.value) + ' ' + i.t('common.egp')"
        />
        <nv-stat
          [label]="i.t('manage.overdueNow')"
          [value]="tot.overdue"
          [tone]="tot.overdue ? 'urgent' : undefined"
          [hint]="tot.avgResponseMinutes != null ? i.t('manage.avgResponse') + ': ' + i.dur(tot.avgResponseMinutes) : null"
        />
      </section>

      @if (holdStage(); as st) {
        <nv-to-assign [stage]="st" />
      }

      @if (d.overdueLeads.length) {
        <section class="panel overflow-hidden border-urgent">
          <nv-panel-title>
            {{ i.t('manage.overdueNow') }}
            @if (tot.overdue > d.overdueLeads.length) {
              <a aside routerLink="/all-leads" [queryParams]="{ overdue: 1 }" class="text-[13px] font-medium text-action">{{ i.t('paging.seeAll') }} ({{ tot.overdue }})</a>
            }
          </nv-panel-title>
          <div class="overflow-x-auto">
            <table class="table-std">
              <thead>
                <tr>
                  <th>{{ i.t('common.client') }}</th>
                  <th>{{ i.t('common.holder') }}</th>
                  <th>{{ i.t('common.clock') }}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (l of d.overdueLeads; track l.id) {
                  <tr>
                    <td>
                      <a [routerLink]="['/lead', l.id]" class="font-semibold text-ink">{{ l.client.name }}</a>
                      <span class="block text-[13px] text-ink-muted">{{ txt.want(l) }}</span>
                    </td>
                    <td>
                      {{ l.holder?.name ?? '—' }}
                      <span class="block text-xs text-ink-muted">{{ joinNames(l.team?.name, l.salesManager?.name) }}</span>
                    </td>
                    <td><nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" /></td>
                    <td>
                      @if (access.rowAction(l); as act) {
                        @let verb = act === 'recycle' ? i.t('common.recycle') : act === 'assign' ? i.t('common.send') : i.t('common.moveLead');
                        <button type="button" class="btn btn-move whitespace-nowrap" [attr.aria-label]="verb + ': ' + l.client.name" (click)="mover.open(l, act)">{{ verb }}</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }

      <section class="panel overflow-hidden">
        <nv-panel-title>{{ scope() === 'TEAM' ? i.t('common.salesman') : scope() === 'SALES_UNIT' ? i.t('manage.teams') : i.t('manage.units') }}</nv-panel-title>
        <div class="overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('manage.name') }}</th>
                @if (scope() !== 'TEAM') {
                  <th>{{ i.t('manage.headcount') }}</th>
                }
                <th>{{ i.t('manage.interestedToday') }}</th>
                <th>{{ i.t('manage.meetingsWeek') }}</th>
                <th>{{ i.t('manage.dealsMonth') }}</th>
                <th>{{ i.t('manage.openFresh') }}</th>
                <th>{{ i.t('manage.overdue') }}</th>
                <th>{{ i.t('manage.avgResponse') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (r of d.rows; track r.id) {
                <tr>
                  <td class="font-semibold">
                    @if (drill(r.kind); as href) {
                      <a [routerLink]="href" [queryParams]="{ id: r.id }" class="text-action">{{ r.name }}</a>
                    } @else {
                      {{ r.name }}
                    }
                  </td>
                  @if (scope() !== 'TEAM') {
                    <td>{{ r.headcount }}</td>
                  }
                  <td><nv-progress [value]="r.today.interested" [target]="r.target.interestedPerDay" /></td>
                  <td><nv-progress [value]="r.week.meeting" [target]="r.target.meetingsPerWeek" /></td>
                  <td>{{ r.month.doneDeal }}<span class="text-ink-muted"> + {{ r.month.reservation }}</span></td>
                  <td>{{ r.openFresh }}</td>
                  <td [class]="r.overdue ? 'font-semibold text-urgent' : ''">{{ r.overdue }}</td>
                  <td>{{ r.avgResponseMinutes != null ? i.dur(r.avgResponseMinutes) : '—' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (!d.rows.length) {
          <nv-empty>{{ i.t('common.noData') }}</nv-empty>
        }
      </section>

      <div class="grid gap-6 max-lg:grid-cols-1" [class]="scope() === 'COMPANY' ? 'grid-cols-1' : 'grid-cols-2'">
        <section class="panel">
          <nv-panel-title>{{ i.t('manage.funnel') }}</nv-panel-title>
          <div class="p-5"><nv-bar-list [items]="funnel()" /></div>
        </section>
        <!-- The company page has its marketing section right below, with the same totals by channel. -->
        @if (scope() !== 'COMPANY') {
        <section class="panel overflow-hidden">
          <nv-panel-title>{{ i.t('manage.bySource') }}</nv-panel-title>
          <div class="overflow-x-auto">
            <table class="table-std">
              <thead>
                <tr>
                  <th>{{ i.t('common.source') }}</th>
                  <th>{{ i.t('manage.leads') }}</th>
                  <th>{{ i.t('manage.interested') }}</th>
                  <th>{{ i.t('manage.deals') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (b of d.bySource; track b.source) {
                  <tr>
                    <td>{{ i.t('sources.' + b.source) }}</td>
                    <td>{{ num(b.leads) }}</td>
                    <td>
                      <!-- Flex items keep the count and the percentage apart in Arabic, where bidi would run "1" and "100%" together. -->
                      <span class="inline-flex items-baseline gap-1.5">
                        <span>{{ num(b.interested) }}</span>
                        <span class="text-xs text-ink-muted" aria-hidden="true">·</span>
                        <span class="text-xs text-ink-muted">{{ b.leads ? round((b.interested / b.leads) * 100) : 0 }}%</span>
                      </span>
                    </td>
                    <td>{{ b.deals }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (!d.bySource.length) {
            <nv-empty>{{ i.t('common.noData') }}</nv-empty>
          }
        </section>
        }
      </div>
    }
  `,
})
export class DashboardView {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly s = inject(Session);
  protected readonly mover = inject(MoveLeadDialog);
  protected readonly access = inject(LeadMoveAccess);
  readonly scope = input.required<Scope>();
  readonly id = input<string | undefined>();
  readonly title = input.required<string>();
  protected readonly q = query(
    () => ['dashboard', this.scope(), this.id() ?? ''],
    () => api.performance.dashboard(this.scope(), this.id()),
    { refreshMs: 60_000 },
  );
  protected readonly holdStage = computed<LeadStage | null>(() => {
    const sc = this.scope();
    if (sc === 'TEAM' && this.s.has('TEAM_LEADER')) return 'TEAM_LEADER';
    if (sc === 'SALES_UNIT' && this.s.has('SALES_MANAGER')) return 'SALES_MANAGER';
    return null;
  });
  protected readonly funnel = computed(() => {
    const d = this.q.data();
    return d ? LEAD_STATUSES.map((st) => ({ label: this.i.t(`actions.${st}`), value: d.funnel[st] })) : [];
  });
  protected readonly money = fmtMoney;
  protected readonly num = fmtNumber;
  protected readonly round = Math.round;
  protected max1 = (n: number) => Math.max(1, n);
  protected drill = (kind: string) => DRILL[kind] ?? null;
  protected joinNames = (...n: Array<string | null | undefined>) => n.filter(Boolean).join(' · ');
}
