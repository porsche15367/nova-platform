import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { LEAD_KINDS, LEAD_STAGES, LEAD_STATUSES, type LeadKind, type LeadStage, type LeadStatus } from '@nova/shared';
import { api, query } from '../core/api';
import { I18n } from '../core/i18n';
import { ActionForm } from '../ui/action-form';
import { HlmCheckbox } from '../ui/hlm/checkbox';
import { Select, type SelectOption } from '../ui/select';
import { Icon } from '../ui/icons';
import { LeadText, nowSignal, ResponseClock } from '../ui/lead-bits';
import { Empty, Notice, OutcomeBadge, PageHeader, Stat } from '../ui/ui';

/** The salesman's screen: fresh leads on the clock, cold calls off it, and the selected lead to act on. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ActionForm, Empty, Icon, Notice, OutcomeBadge, PageHeader, ResponseClock, Stat],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('leads.title')" [subtitle]="i.t('leads.subtitle')" />
    @let p = perf.data();
    @if (confirmation(); as text) {
      <nv-notice tone="success">{{ text }}</nv-notice>
    }
    <section class="grid grid-cols-4 gap-4 max-lg:grid-cols-2" aria-label="Today">
      <nv-stat
        [label]="i.t('leads.interestedToday')"
        [value]="p?.today?.interested ?? '—'"
        [of]="p?.target?.interestedPerDay"
        [progress]="p ? p.today.interested / max1(p.target.interestedPerDay) : 0"
        [tone]="p && p.today.interested >= p.target.interestedPerDay ? 'positive' : undefined"
        [hint]="p && p.today.interested >= p.target.interestedPerDay ? i.t('common.targetMet') : null"
      />
      <nv-stat
        [label]="i.t('leads.meetingsWeek')"
        [value]="p?.week?.meeting ?? '—'"
        [of]="p?.target?.meetingsPerWeek"
        [progress]="p ? p.week.meeting / max1(p.target.meetingsPerWeek) : 0"
        [tone]="p && p.week.meeting >= p.target.meetingsPerWeek ? 'positive' : undefined"
        [hint]="p && p.week.meeting >= p.target.meetingsPerWeek ? i.t('common.targetMet') : null"
      />
      <nv-stat [label]="i.t('leads.callbacksToday')" [value]="counts.data()?.callbacks ?? '—'" tone="clock" [hint]="nextCallback()" />
      <nv-stat [label]="i.t('leads.avgFirst')" [value]="p?.avgResponseMinutes != null ? p!.avgResponseMinutes + ' ' + i.t('common.min') : '—'" />
    </section>

    <div class="flex flex-wrap items-start gap-6">
      <section class="panel min-w-0 flex-[1_1_420px] overflow-hidden" aria-label="Lead list">
        <div role="tablist" aria-label="Lead type" class="flex border-b border-line px-2">
          @for (k of kinds; track k) {
            <button
              type="button"
              role="tab"
              [attr.aria-selected]="tab() === k"
              (click)="pickTab(k)"
              class="h-12 cursor-pointer border-0 border-b-2 bg-transparent px-3 font-semibold"
              [class]="tab() === k ? 'border-action text-action' : 'border-transparent text-ink-muted hover:text-ink'"
            >
              {{ k === 'FRESH' ? i.t('leads.fresh') : i.t('leads.cold') }}
              <span class="ms-1.5 rounded-full px-2 text-xs" [class]="k === 'FRESH' ? 'bg-urgent-soft text-urgent' : 'bg-sunken text-ink-muted'">
                {{ k === 'FRESH' ? (counts.data()?.fresh ?? 0) : (counts.data()?.cold ?? 0) }}
              </span>
            </button>
          }
        </div>
        <div class="px-4 py-2.5 text-[13px]" [class]="tab() === 'FRESH' ? 'bg-action-soft text-action' : 'bg-sunken text-ink-muted'">
          {{ tab() === 'FRESH' ? i.t('leads.freshHint', { n: rules.data()?.clockMinutes ?? 15 }) : i.t('leads.coldHint') }}
        </div>
        @if (!leads.data()) {
          <nv-empty>{{ i.t('common.loading') }}</nv-empty>
        } @else if (!open().length) {
          <nv-empty>{{ i.t('leads.empty') }}</nv-empty>
        } @else {
          <ul class="m-0 list-none p-0">
            @for (l of open(); track l.id) {
              <li>
                <button
                  type="button"
                  (click)="selected.set(l.id)"
                  [attr.aria-current]="current()?.id === l.id ? 'true' : null"
                  class="flex w-full cursor-pointer items-center gap-3 border-0 border-b border-line px-4 py-3 text-start text-ink"
                  [class]="current()?.id === l.id ? 'bg-action-soft' : 'bg-transparent hover:bg-sunken'"
                >
                  <div class="min-w-0 flex-1">
                    <div class="font-semibold">{{ l.client.name }}</div>
                    <div class="text-[13px] leading-5 text-ink-muted">{{ txt.want(l) }}</div>
                    <div class="text-xs leading-[18px] text-ink-muted">{{ txt.source(l) }} · {{ i.ago(l.assignedAt) }}</div>
                  </div>
                  @if (l.clockDeadline) {
                    <nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" />
                  } @else if (l.status !== 'NEW') {
                    <nv-outcome [status]="l.status" />
                  } @else {
                    <span class="text-xs text-ink-muted">{{ i.t('clock.noClock') }}</span>
                  }
                </button>
              </li>
            }
          </ul>
        }
      </section>

      @if (current(); as c) {
        <section class="panel flex min-w-0 flex-[1.4_1_480px] flex-col gap-5 p-6" aria-labelledby="lead-name">
          <div class="flex flex-wrap items-start gap-3">
            <div class="flex-[1_1_220px]">
              <h2 id="lead-name" class="m-0 text-lg leading-7 font-semibold">{{ c.client.name }}</h2>
              <div class="text-ink-muted"><span dir="ltr">{{ c.client.phone }}</span> · {{ i.t('leads.assignedBy', { ago: i.ago(c.assignedAt) }) }}</div>
            </div>
            <nv-clock [deadline]="c.clockDeadline" [assignedAt]="c.assignedAt" [bar]="false" />
            <a [href]="tel(c.client.phone)" class="inline-flex h-10 items-center gap-2 rounded-lg bg-action px-4 font-semibold text-action-ink no-underline">
              <nv-icon name="phone" />
              {{ i.t('leads.callClient') }}
            </a>
          </div>
          <dl class="m-0 grid grid-cols-3 gap-x-5 gap-y-3 rounded-lg bg-sunken p-4 max-sm:grid-cols-2">
            @for (row of info(); track row[0]) {
              <div>
                <dt class="text-[13px] text-ink-muted">{{ row[0] }}</dt>
                <dd class="m-0 font-semibold">{{ row[1] }}</dd>
              </div>
            }
          </dl>
          @if (c.note) {
            <p class="m-0 text-ink-muted">{{ c.note }}</p>
          }
          @for (id of [c.id]; track id) {
            <nv-action-form [lead]="c" (saved)="confirm($event)" />
          }
        </section>
      }
    </div>
  `,
})
export class MyLeadsPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  protected readonly kinds = ['FRESH', 'COLD'] as const;
  protected readonly tab = signal<'FRESH' | 'COLD'>('FRESH');
  protected readonly selected = signal<string | null>(null);
  protected readonly confirmation = signal<string | null>(null);
  private confirmTimer?: ReturnType<typeof setTimeout>;
  protected confirm(text: string) {
    this.confirmation.set(text);
    clearTimeout(this.confirmTimer);
    this.confirmTimer = setTimeout(() => this.confirmation.set(null), 8000);
  }
  protected readonly leads = query(() => ['leads', 'mine', this.tab()], () => api.leads.list({ view: 'mine', kind: this.tab() }), { refreshMs: 30_000 });
  protected readonly counts = query(() => ['counts'], () => api.leads.counts());
  protected readonly perf = query(() => ['perf', 'me'], () => api.performance.me());
  protected readonly rules = query(() => ['rules'], () => api.settings.rules());
  protected readonly callbacks = query(() => ['leads', 'callbacks'], () => api.leads.list({ view: 'callbacks' }));
  protected readonly open = computed(() => (this.leads.data() ?? []).filter((l) => !['NOT_INTERESTED', 'DONE_DEAL'].includes(l.status)));
  protected readonly current = computed(() => {
    const list = this.open();
    return list.find((l) => l.id === this.selected()) ?? list[0] ?? null;
  });
  protected readonly nextCallback = computed(() => {
    const cb = this.callbacks.data()?.[0];
    return cb ? `${this.i.dt(cb.callbackAt)}, ${cb.client.name}` : null;
  });
  protected readonly info = computed<Array<[string, string]>>(() => {
    const c = this.current();
    if (!c) return [];
    const t = this.i.t;
    return [
      [t('leads.lookingFor'), c.propertyType ? t(`types.${c.propertyType}`) : '—'],
      [t('leads.budget'), this.txt.budget(c)],
      [t('common.source'), this.txt.source(c)],
      [t('leads.project'), c.project ?? '—'],
      [t('leads.developer'), c.developer ?? '—'],
      [t('leads.roomsBaths'), `${c.rooms ?? '—'}, ${c.bathrooms ?? '—'}`],
    ];
  });

  protected pickTab(k: 'FRESH' | 'COLD') {
    this.tab.set(k);
    this.selected.set(null);
  }
  protected max1 = (n: number) => Math.max(1, n);
  protected tel = (phone: string) => `tel:${phone.replace(/\s/g, '')}`;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, HlmCheckbox, OutcomeBadge, PageHeader, ResponseClock, Select],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('allLeads.title')" [subtitle]="i.t('allLeads.subtitle')" />
    <div class="flex flex-wrap items-end gap-3">
      <input class="input w-64" type="search" [placeholder]="i.t('common.search')" [attr.aria-label]="i.t('common.search')" [(ngModel)]="q" />
      <nv-select class="w-48" [ariaLabel]="i.t('common.status')" [options]="statusOptions" [(ngModel)]="status" />
      <nv-select class="w-48" [ariaLabel]="i.t('common.stage')" [options]="stageOptions" [(ngModel)]="stage" />
      <nv-select class="w-44" [ariaLabel]="i.t('intake.kind')" [options]="kindOptions" [(ngModel)]="kind" />
      <label class="flex h-10 cursor-pointer items-center gap-2"><hlm-checkbox [(ngModel)]="overdue" />{{ i.t('manage.overdueNow') }}</label>
    </div>
    <section class="panel overflow-hidden">
      @if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t('common.noData') }}</nv-empty>
      } @else {
        <div class="overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('common.client') }}</th>
                <th>{{ i.t('common.status') }}</th>
                <th>{{ i.t('common.holder') }}</th>
                <th>{{ i.t('common.clock') }}</th>
                <th>{{ i.t('common.added') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (l of list.data(); track l.id) {
                <tr>
                  <td>
                    <a [routerLink]="['/lead', l.id]" class="font-semibold text-action">{{ l.client.name }}</a>
                    <span class="block text-[13px] text-ink-muted">{{ txt.want(l) }}</span>
                  </td>
                  <td><nv-outcome [status]="l.status" /></td>
                  <td>
                    {{ l.holder?.name ?? '—' }}
                    <span class="block text-xs text-ink-muted">{{ i.t('stages.' + l.stage) }}{{ l.team ? ' · ' + l.team.name : '' }}</span>
                  </td>
                  <td>
                    @if (l.clockDeadline) {
                      <nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" />
                    } @else {
                      —
                    }
                  </td>
                  <td class="text-ink-muted">{{ txt.source(l) }}<span class="block text-xs">{{ i.ago(l.createdAt) }}</span></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class AllLeadsPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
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
  protected readonly q = signal('');
  protected readonly status = signal<LeadStatus | ''>('');
  protected readonly stage = signal<LeadStage | ''>('');
  protected readonly kind = signal<LeadKind | ''>('');
  protected readonly overdue = signal(false);
  protected readonly list = query(
    () => ['leads', 'all', this.q(), this.status(), this.stage(), this.kind(), this.overdue()],
    () =>
      api.leads.list({
        view: this.overdue() ? 'overdue' : 'all',
        q: this.q() || undefined,
        status: this.status() || undefined,
        stage: this.stage() || undefined,
        kind: this.kind() || undefined,
        limit: 200,
      }),
  );
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('callbacks.title')" [subtitle]="i.t('callbacks.subtitle')" />
    <section class="panel overflow-hidden">
      @if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!q.data()!.length) {
        <nv-empty>{{ i.t('callbacks.empty') }}</nv-empty>
      } @else {
        <div class="overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('callbacks.due') }}</th>
                <th>{{ i.t('common.client') }}</th>
                <th>{{ i.t('common.request') }}</th>
                <th>{{ i.t('common.phone') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (l of q.data(); track l.id) {
                @let late = isLate(l.callbackAt);
                <tr>
                  <td>
                    <span class="rounded-[4px] px-2 py-0.5 text-xs font-semibold" [class]="late ? 'bg-urgent text-urgent-ink' : 'bg-clock-soft text-clock-ink'">
                      {{ late ? i.t('callbacks.overdue') + ' · ' : '' }}{{ i.dt(l.callbackAt) }}
                    </span>
                  </td>
                  <td class="font-semibold"><a routerLink="/leads" class="text-ink">{{ l.client.name }}</a></td>
                  <td class="text-ink-muted">{{ txt.want(l) }}</td>
                  <td><a [href]="'tel:' + l.client.phone.replaceAll(' ', '')" dir="ltr" class="text-action">{{ l.client.phone }}</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class CallbacksPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly now = nowSignal();
  protected readonly q = query(() => ['leads', 'callbacks'], () => api.leads.list({ view: 'callbacks' }));
  protected isLate(at: string | null) {
    return !!at && new Date(at).getTime() < this.now();
  }
}
