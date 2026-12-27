import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LEAD_KINDS, LEAD_STAGES, LEAD_STATUSES, type LeadKind, type LeadStage, type LeadStatus } from '@nova/shared';
import { api, debounced, pagedQuery, query } from '../core/api';
import { LoadMore } from '../ui/paging';
import { I18n } from '../core/i18n';
import { Session } from '../core/session';
import { LeadMoveAccess, MoveLeadDialog } from '../ui/move-lead-dialog';
import { HlmCheckbox } from '../ui/hlm/checkbox';
import { Select, type SelectOption } from '../ui/select';
import { LeadText, ResponseClock } from '../ui/lead-bits';
import { Empty, OutcomeBadge, PageHeader } from '../ui/ui';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, HlmCheckbox, LoadMore, OutcomeBadge, PageHeader, ResponseClock, Select],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('allLeads.title')" [subtitle]="i.t('allLeads.subtitle')" />
    <div class="flex flex-wrap items-end gap-3">
      <input class="input w-64" type="search" [placeholder]="i.t('common.search')" [attr.aria-label]="i.t('common.search')" [(ngModel)]="q" />
      <nv-select class="w-48" [ariaLabel]="i.t('common.status')" [options]="statusOptions" [(ngModel)]="status" />
      <nv-select class="w-48" [ariaLabel]="i.t('common.stage')" [options]="stageOptions" [(ngModel)]="stage" />
      <nv-select class="w-44" [ariaLabel]="i.t('intake.kind')" [options]="kindOptions" [(ngModel)]="kind" />
      <nv-select class="w-56" [ariaLabel]="i.t('campaigns.campaign')" [options]="campaignOptions()" [(ngModel)]="campaign" />
      <label class="flex h-10 cursor-pointer items-center gap-2"><hlm-checkbox [(ngModel)]="overdue" />{{ i.t('manage.overdueNow') }}</label>
    </div>
    <section class="panel overflow-hidden">
      @if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t('common.noData') }}</nv-empty>
      } @else {
        <div class="relative overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('common.client') }}</th>
                <th>{{ i.t('common.status') }}</th>
                <th>{{ i.t('common.holder') }}</th>
                <th>{{ i.t('common.clock') }}</th>
                <th class="max-xl:hidden">{{ i.t('common.added') }}</th>
                @if (canMove()) {
                  <th><span class="sr-only">{{ i.t('common.moveLead') }}</span></th>
                }
              </tr>
            </thead>
            <tbody>
              @for (l of list.data(); track l.id) {
                <tr>
                  <td class="max-w-36 min-w-32 xl:max-w-64">
                    <a [routerLink]="['/lead', l.id]" class="block truncate font-semibold text-action" [title]="l.client.name">{{ l.client.name }}</a>
                    <span class="block truncate text-[13px] text-ink-muted" [title]="txt.want(l)">{{ txt.want(l) }}</span>
                  </td>
                  <td>
                    <nv-outcome [status]="l.status" />
                    @if (txt.next(l); as nx) {
                      <span class="mt-0.5 block max-w-44 text-xs text-ink-muted">{{ nx }}</span>
                    }
                  </td>
                  <td>
                    {{ l.holder?.name ?? '—' }}
                    <span class="block text-xs whitespace-nowrap text-ink-muted">{{ i.t('stages.' + l.stage) }}{{ l.team ? ' · ' + l.team.name : '' }}</span>
                  </td>
                  <td>
                    @if (l.clockDeadline) {
                      <nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" />
                    } @else {
                      —
                    }
                  </td>
                  <td class="max-w-40 text-ink-muted max-xl:hidden">
                    <span class="block truncate" [title]="l.campaign ? l.campaign.name + ' · ' + txt.source(l) : txt.source(l)">{{ l.campaign?.name ?? txt.source(l) }}</span>
                    <span class="block text-xs whitespace-nowrap">{{ i.ago(l.createdAt) }}</span>
                  </td>
                  @if (canMove()) {
                    <td class="w-px text-end">
                      @if (access.rowAction(l); as act) {
                        @let verb = act === 'recycle' ? i.t('common.recycle') : act === 'assign' ? i.t('common.send') : i.t('common.moveLead');
                        <button type="button" class="btn btn-secondary h-9 px-3 text-[13px] whitespace-nowrap" [attr.aria-label]="verb + ': ' + l.client.name" (click)="mover.open(l, act)">
                          {{ verb }}
                        </button>
                      }
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
        <nv-load-more class="border-t border-line" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
  `,
})
export class AllLeadsPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly s = inject(Session);
  protected readonly mover = inject(MoveLeadDialog);
  protected readonly access = inject(LeadMoveAccess);
  /** Managers move leads; Operations and Finance only look. The server still decides who can receive it. */
  protected readonly canMove = computed(() => this.s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'));
  protected readonly statusOptions: SelectOption[] = [
    { value: '', label: `${this.i.t('common.status')}: ${this.i.t('common.all')}` },
    ...LEAD_STATUSES.map((s) => ({ value: s, label: this.i.t('actions.' + s) })),
  ];
  protected readonly stageOptions: SelectOption[] = [
    { value: '', label: `${this.i.t('common.stage')}: ${this.i.t('common.all')}` },
    ...LEAD_STAGES.map((s) => ({ value: s, label: this.i.t('stages.' + s) })),
  ];
  protected readonly kindOptions: SelectOption[] = [
    { value: '', label: `${this.i.t('intake.kind')}: ${this.i.t('common.all')}` },
    ...LEAD_KINDS.map((k) => ({ value: k, label: k === 'FRESH' ? this.i.t('leads.fresh') : this.i.t('leads.cold') })),
  ];
  // Filters live in the URL (so "See all" on a dashboard can link here filtered); a change starts from the top.
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly init = this.route.snapshot.queryParamMap;
  protected readonly q = signal(this.init.get('q') ?? '');
  protected readonly status = signal<LeadStatus | ''>(pickOf(this.init.get('status'), LEAD_STATUSES));
  protected readonly stage = signal<LeadStage | ''>(pickOf(this.init.get('stage'), LEAD_STAGES));
  protected readonly kind = signal<LeadKind | ''>(pickOf(this.init.get('kind'), LEAD_KINDS));
  protected readonly overdue = signal(this.init.get('overdue') === '1');
  /** A campaign's id, or NONE for leads that came from no campaign. */
  protected readonly campaign = signal(this.init.get('campaign') ?? '');
  private readonly campaigns = query(() => ['campaigns', 'filter'], () => api.campaigns.options());
  /** The one in the URL may be older than the 50 newest: it is fetched on its own so its name still shows. */
  private readonly linked = query(
    () => {
      const id = this.campaign();
      const list = this.campaigns.data();
      return id && id !== 'NONE' && list && !list.some((c) => c.id === id) ? ['campaigns', 'one', id] : null;
    },
    (k) => api.campaigns.options({ id: String(k[2]) }),
  );
  protected readonly campaignOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i.t('campaigns.any') },
    { value: 'NONE', label: this.i.t('campaigns.none') },
    ...[...new Map([...(this.linked.data() ?? []), ...(this.campaigns.data() ?? [])].map((c) => [c.id, c])).values()].map((c) => ({ value: c.id, label: c.name })),
  ]);
  /** The search box waits for a pause in typing before it asks the server. */
  private readonly qDebounced = debounced(this.q, 300);
  protected readonly list = pagedQuery(
    () => ['leads', 'all', this.qDebounced(), this.status(), this.stage(), this.kind(), this.overdue(), this.campaign()],
    (_k, cursor) =>
      api.leads.list({
        view: this.overdue() ? 'overdue' : 'all',
        q: this.qDebounced() || undefined,
        status: this.status() || undefined,
        stage: this.stage() || undefined,
        kind: this.kind() || undefined,
        campaignId: this.campaign() || undefined,
        cursor,
      }),
  );
  constructor() {
    effect(() => {
      const queryParams = {
        q: this.qDebounced() || null,
        status: this.status() || null,
        stage: this.stage() || null,
        kind: this.kind() || null,
        campaign: this.campaign() || null,
        overdue: this.overdue() ? '1' : null,
      };
      untracked(() => void this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge', replaceUrl: true }));
    });
  }
}

function pickOf<T extends string>(v: string | null, list: readonly T[]): T | '' {
  return v && (list as readonly string[]).includes(v) ? (v as T) : '';
}
