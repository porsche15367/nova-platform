import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { conversionPct, LEAD_SOURCES, LOST_REASONS, type CampaignCounts, type CampaignStats, type LeadSource } from '@nova/shared';
import { api, errorMessage, query } from '../core/api';
import { fmtMoney, fmtNumber, I18n } from '../core/i18n';
import { BarList } from './lead-bits';
import { localDay } from './plan-bits';
import { Select, type SelectOption } from './select';
import { Empty, Notice, PanelTitle } from './ui';

/** Bars in the chart; the table under it has every campaign. */
const TOP = 10;
const FUNNEL = ['leads', 'interested', 'meetings', 'reservations', 'doneDeals'] as const;
const FUNNEL_WORD: Record<(typeof FUNNEL)[number], string> = { leads: 'leads', interested: 'interested', meetings: 'meetings', reservations: 'reservations', doneDeals: 'deals' };

/**
 * What marketing brings in, for the CEO, the GM and sales directors. One filter row drives everything below it.
 * Picking a bar narrows the funnel and the lost reasons to that campaign. Bars are one hue: length carries the number,
 * and every number is written out.
 */
@Component({
  selector: 'nv-campaign-insights',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BarList, Empty, FormsModule, Notice, PanelTitle, RouterLink, Select],
  host: { class: 'flex flex-col gap-6' },
  template: `
    <div class="flex flex-wrap items-end gap-3">
      <div class="w-full">
        <h2 class="m-0 text-xl leading-7 font-semibold">{{ i.t('campaigns.insights.title') }}</h2>
        <p class="m-0 text-[13px] text-ink-muted">{{ i.t('campaigns.insights.hint') }}</p>
      </div>
      <label class="field max-sm:flex-1">{{ i.t('campaigns.insights.from') }}<input class="input" type="date" [max]="to()" [ngModel]="from()" (ngModelChange)="$event && from.set($event)" /></label>
      <label class="field max-sm:flex-1">{{ i.t('campaigns.insights.to') }}<input class="input" type="date" [min]="from()" [ngModel]="to()" (ngModelChange)="$event && to.set($event)" /></label>
      <nv-select class="w-44 max-sm:w-full" [ariaLabel]="i.t('campaigns.channel')" [options]="channelOptions" [(ngModel)]="channel" />
      <nv-select class="w-52 max-sm:w-full" [ariaLabel]="i.t('campaigns.project')" [options]="projectOptions()" [(ngModel)]="project" />
    </div>
    @if (q.error()) {
      <nv-notice tone="error">{{ message(q.error()) }}</nv-notice>
    }
    @if (q.data(); as d) {
      @if (!d.totals.leads) {
        <section class="panel"><nv-empty>{{ i.t('campaigns.insights.empty') }}</nv-empty></section>
      } @else {
        <div class="grid grid-cols-2 gap-6 max-lg:grid-cols-1">
          <section class="panel min-w-0 overflow-hidden">
            <nv-panel-title>{{ i.t('campaigns.insights.top') }}
              @if (d.campaigns.length > TOP) {
                <span aside class="text-[13px] text-ink-muted">{{ i.t('campaigns.insights.topHint', { n: TOP }) }}</span>
              }
            </nv-panel-title>
            <ul class="m-0 flex list-none flex-col p-2">
              @for (c of top(); track key(c)) {
                @let on = only() === key(c);
                <li>
                  <button
                    type="button"
                    class="grid w-full cursor-pointer grid-cols-[minmax(110px,190px)_1fr_auto] items-center gap-3 max-sm:grid-cols-[1fr_auto] max-sm:gap-y-1 rounded-lg border-0 px-3 py-2 text-start text-ink max-sm:min-h-11"
                    [class]="on ? 'bg-action-soft' : 'bg-transparent hover:bg-sunken'"
                    [attr.aria-pressed]="on"
                    [title]="tip(c)"
                    [attr.aria-label]="i.t('campaigns.insights.showBar', { name: name(c) }) + '. ' + tip(c)"
                    (click)="only.set(on ? null : key(c))"
                  >
                    <span dir="auto" class="text-[13px] max-sm:col-span-2 sm:truncate rtl:text-right" [class.font-semibold]="on">{{ name(c) }}</span>
                    <span class="h-3 rounded-sm bg-sunken"><span class="block h-3 rounded-sm" [class]="c.campaign ? 'bg-action' : 'bg-ink-muted'" [style.width.%]="(c.leads / max()) * 100"></span></span>
                    <span class="tabular min-w-10 text-end font-semibold">{{ num(c.leads) }}</span>
                  </button>
                </li>
              }
            </ul>
          </section>
          <section class="panel min-w-0 overflow-hidden">
            <nv-panel-title>{{ i.t('campaigns.insights.funnel') }}
              @if (picked()) {
                <button aside type="button" class="link text-[13px]" (click)="only.set(null)">{{ i.t('campaigns.insights.showAll') }}</button>
              }
            </nv-panel-title>
            <div class="flex flex-col gap-4 p-5">
              <p class="m-0 text-[13px] font-medium text-ink-muted" aria-live="polite">{{ picked() ? name(picked()!) : i.t('campaigns.insights.all') }}</p>
              <nv-bar-list [items]="funnel()" />
            </div>
          </section>
          <section class="panel min-w-0 overflow-hidden">
            <nv-panel-title>{{ i.t('campaigns.insights.channels') }}</nv-panel-title>
            <div class="relative overflow-x-auto">
              <table class="table-std">
                <thead>
                  <tr>
                    <th>{{ i.t('campaigns.channel') }}</th>
                    <th>{{ i.t('campaigns.insights.leads') }}</th>
                    <th>{{ i.t('campaigns.insights.interested') }}</th>
                    <th>{{ i.t('campaigns.insights.deals') }}</th>
                    <th>{{ i.t('campaigns.insights.conversion') }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (c of d.channels; track c.channel) {
                    <tr>
                      <td>{{ i.t('sources.' + c.channel) }}</td>
                      <td>{{ num(c.leads) }}</td>
                      <td>{{ num(c.interested) }}</td>
                      <td>{{ num(c.doneDeals) }}</td>
                      <td>{{ pct(c) }}%</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </section>
          <section class="panel min-w-0 overflow-hidden">
            <nv-panel-title>{{ i.t('campaigns.insights.lost') }}<span aside class="text-[13px] text-ink-muted">{{ lostTotal() ? i.t('campaigns.insights.lostNo', { n: lostTotal() }) : '' }}</span></nv-panel-title>
            @if (lost().length) {
              <div class="p-5"><nv-bar-list [items]="lost()" /></div>
            } @else {
              <nv-empty>{{ i.t('campaigns.insights.lostNone') }}</nv-empty>
            }
          </section>
        </div>
        <section class="panel overflow-hidden">
          <nv-panel-title>{{ i.t('campaigns.insights.all') }}</nv-panel-title>
          <div class="relative overflow-x-auto">
            <table class="table-std [&_td]:px-2 [&_td:first-child]:ps-5 [&_th]:px-2 [&_th:first-child]:ps-5">
              <thead>
                <tr>
                  <th>{{ i.t('campaigns.campaign') }}</th>
                  <th>{{ i.t('campaigns.insights.leads') }}</th>
                  <th>{{ i.t('campaigns.insights.interested') }}</th>
                  <th>{{ i.t('campaigns.insights.meetings') }}</th>
                  <th>{{ i.t('campaigns.insights.reservations') }}</th>
                  <th>{{ i.t('campaigns.insights.deals') }}</th>
                  <th>{{ i.t('campaigns.insights.value') }}</th>
                  <th>{{ i.t('campaigns.insights.conversion') }}</th>
                  <th>{{ i.t('campaigns.insights.firstCall') }}</th>
                  <th>{{ i.t('campaigns.insights.budget') }}</th>
                  <th>{{ i.t('campaigns.insights.costLead') }}</th>
                  <th>{{ i.t('campaigns.insights.costDeal') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (c of d.campaigns; track key(c)) {
                  <tr>
                    <td class="min-w-40">
                      <a class="link" routerLink="/all-leads" [queryParams]="{ campaign: key(c) }"><bdi>{{ name(c) }}</bdi></a>
                      @if (c.campaign) {
                        <span class="block text-xs text-ink-muted">{{ i.t('sources.' + c.campaign.channel) }}{{ c.campaign.status === 'CLOSED' ? ' · ' + i.t('campaigns.status.CLOSED') : '' }}</span>
                      }
                    </td>
                    <td>{{ num(c.leads) }}</td>
                    <td>{{ num(c.interested) }}</td>
                    <td>{{ num(c.meetings) }}</td>
                    <td>{{ num(c.reservations) }}</td>
                    <td>{{ num(c.doneDeals) }}</td>
                    <td class="whitespace-nowrap">{{ c.dealValue ? money(c.dealValue) : '—' }}</td>
                    <td>{{ pct(c) }}%</td>
                    <td class="whitespace-nowrap">{{ c.avgFirstResponseMinutes != null ? i.dur(c.avgFirstResponseMinutes) : '—' }}</td>
                    <td class="whitespace-nowrap">{{ c.budget ? money(c.budget) : '—' }}</td>
                    <td>{{ c.costPerLead ? num(c.costPerLead) : '—' }}</td>
                    <td>{{ c.costPerDeal ? num(c.costPerDeal) : '—' }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <p class="m-0 border-t border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('campaigns.insights.costHint') }}</p>
        </section>
      }
    } @else if (!q.error()) {
      <section class="panel"><nv-empty>{{ i.t('common.loading') }}</nv-empty></section>
    }
  `,
})
export class CampaignInsightsPanel {
  protected readonly i = inject(I18n);
  protected readonly TOP = TOP;
  protected readonly num = fmtNumber;
  protected readonly money = fmtMoney;
  protected readonly pct = conversionPct;
  protected readonly message = errorMessage;
  protected readonly to = signal(localDay());
  protected readonly from = signal(localDay().slice(0, 8) + '01');
  protected readonly channel = signal<LeadSource | ''>('');
  protected readonly project = signal('');
  protected readonly q = query(
    () => ['campaigns', 'insights', this.from(), this.to(), this.channel(), this.project()],
    () => api.campaigns.insights({ from: this.from(), to: this.to(), channel: this.channel() || undefined, projectId: this.project() || undefined }),
  );
  protected readonly channelOptions: SelectOption[] = [
    { value: '', label: this.i.t('campaigns.insights.anyChannel') },
    ...LEAD_SOURCES.map((s) => ({ value: s, label: this.i.t('sources.' + s) })),
  ];
  protected readonly projectOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i.t('campaigns.insights.anyProject') },
    ...(this.q.data()?.projects ?? []).map((p) => ({ value: p.id, label: p.name })),
  ]);

  /** The campaign whose bar is picked: its id, or NONE. */
  protected readonly only = signal<string | null>(null);
  protected key = (c: CampaignStats) => c.campaign?.id ?? 'NONE';
  protected name = (c: CampaignStats) => c.campaign?.name ?? this.i.t('campaigns.none');
  /** Most leads first. The leads of no campaign stand last, in grey. */
  protected readonly top = computed(() => (this.q.data()?.campaigns ?? []).slice(0, TOP));
  protected readonly max = computed(() => Math.max(1, ...this.top().map((c) => c.leads)));
  protected readonly picked = computed(() => this.top().find((c) => this.key(c) === this.only()) ?? null);
  private readonly shown = computed<CampaignCounts | undefined>(() => this.picked() ?? this.q.data()?.totals);
  protected tip(c: CampaignStats) {
    const t = this.i.t;
    return `${this.name(c)}: ${t('campaigns.insights.leads')} ${c.leads}, ${t('campaigns.insights.interested')} ${c.interested}, ${t('campaigns.insights.deals')} ${c.doneDeals}`;
  }
  protected readonly funnel = computed(() => {
    const c = this.shown();
    if (!c) return [];
    return FUNNEL.map((k) => ({
      label: this.i.t('campaigns.insights.' + FUNNEL_WORD[k]),
      value: c[k],
      hint: k === 'leads' ? undefined : this.i.t('campaigns.insights.ofLeads', { p: c.leads ? Math.round((c[k] / c.leads) * 100) : 0 }),
    }));
  });
  protected readonly lost = computed(() =>
    LOST_REASONS.map((r) => ({ label: this.i.t('lost.reasons.' + r), value: this.shown()?.lost[r] ?? 0 }))
      .filter((r) => r.value)
      .sort((a, b) => b.value - a.value),
  );
  protected readonly lostTotal = computed(() => this.lost().reduce((n, r) => n + r.value, 0));
}
