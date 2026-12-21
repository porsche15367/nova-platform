import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RECYCLABLE_STATUSES, type LeadEvent } from '@nova/shared';
import { api, errorMessage, query } from '../core/api';
import { I18n } from '../core/i18n';
import { Session } from '../core/session';
import { LeadText, ResponseClock } from '../ui/lead-bits';
import { MoveLeadDialog } from '../ui/move-lead-dialog';
import { Empty, Notice, OutcomeBadge, PageHeader, PanelTitle } from '../ui/ui';

const PATH_EVENTS = ['CREATED', 'ASSIGNED', 'MOVED', 'AUTO_SWITCHED', 'RECYCLED'];

/** One lead with its whole lifecycle. Salesmen get the details only: the API leaves history out for them. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Notice, OutcomeBadge, PageHeader, PanelTitle, ResponseClock],
  host: { class: 'contents' },
  template: `
    @if (q.error() && !q.data()) {
      <nv-page-header [title]="i.t('history.title')" [subtitle]="i.t('common.error')" />
    } @else if (q.data(); as l) {
      <nv-page-header [title]="l.client.name" [subtitle]="l.client.phone + ' · ' + i.t('history.title')">
        @if (l.history && (canMove() || canRecycle())) {
          <div class="flex gap-2">
            @if (canMove()) {
              <button type="button" class="btn btn-move" (click)="toggle('move')">{{ i.t('common.moveLead') }}</button>
            }
            @if (canRecycle()) {
              <button type="button" class="btn btn-secondary" (click)="toggle('recycle')">{{ i.t('common.recycle') }}</button>
            }
          </div>
        }
      </nv-page-header>

      <div class="flex flex-wrap items-start gap-6">
        <section class="panel flex min-w-0 flex-[1_1_360px] flex-col gap-4 p-5">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="m-0 flex-1 text-lg font-semibold">{{ txt.want(l) }}</h2>
            <nv-outcome [status]="l.status" />
            <nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" [bar]="false" />
          </div>
          <dl class="m-0 grid grid-cols-2 gap-x-5 gap-y-3 rounded-lg bg-sunken p-4">
            @for (row of info(); track row[0]) {
              <div>
                <dt class="text-[13px] text-ink-muted">{{ row[0] }}</dt>
                <dd class="m-0 font-semibold">{{ row[1] }}</dd>
              </div>
            }
          </dl>
          @if (l.note) {
            <p class="m-0 text-ink-muted">{{ l.note }}</p>
          }
          @if (l.otherRequests.length) {
            <div>
              <h3 class="m-0 mb-2 text-[13px] font-medium text-ink-muted">{{ i.t('leads.otherRequests') }}</h3>
              <ul class="m-0 flex list-none flex-col gap-1 p-0">
                @for (o of l.otherRequests; track o.id) {
                  <li class="flex items-center gap-2">
                    <nv-outcome [status]="o.status" />
                    <a [routerLink]="['/lead', o.id]" class="text-action">{{ o.propertyType ? i.t('types.' + o.propertyType) : i.t('common.request') }}</a>
                    <span class="text-ink-muted">{{ o.holder?.name }}</span>
                  </li>
                }
              </ul>
            </div>
          }
          @if (path().length) {
            <div>
              <h3 class="m-0 mb-2 text-[13px] font-medium text-ink-muted">{{ i.t('history.path') }}</h3>
              <ol class="m-0 flex list-none flex-wrap items-center gap-1 p-0 text-[13px]">
                @for (e of path(); track e.id; let idx = $index, last = $last) {
                  <li class="flex items-center gap-1">
                    @if (idx > 0) {
                      <span aria-hidden="true" class="text-ink-muted rtl:rotate-180">›</span>
                    }
                    <span class="rounded px-1.5" [class]="last ? 'bg-action-soft font-semibold text-action' : ''">{{ e.type === 'CREATED' ? e.actor?.name : str(e.data['toName']) }}</span>
                  </li>
                }
              </ol>
            </div>
          }
          @if (!l.history) {
            <nv-notice>{{ i.t('history.hidden') }}</nv-notice>
          }
        </section>

        @if (l.history) {
          @let history = allHistory();
          <section class="panel min-w-0 flex-[1.4_1_480px] overflow-hidden">
            <nv-panel-title>{{ i.t('history.full') }}<span aside class="text-[13px] text-ink-muted">{{ i.t('history.fullHint') }}</span></nv-panel-title>
            @if (!history.length) {
              <nv-empty>{{ i.t('common.noData') }}</nv-empty>
            } @else {
              @if (olderCursor()) {
                <div class="flex justify-center border-b border-line p-2">
                  <button type="button" class="btn btn-secondary btn-sm inline-flex items-center gap-2" [attr.aria-busy]="loadingOlder()" (click)="showOlder()">
                    <span aria-hidden="true" class="h-4 w-4 rounded-full border-2 border-current border-t-transparent" [class.animate-spin]="loadingOlder()" [class.invisible]="!loadingOlder()"></span>
                    {{ i.t('paging.showOlder') }}
                  </button>
                </div>
              }
              @if (olderError(); as err) {
                <div class="px-5 pt-2"><nv-notice tone="error">{{ err }}</nv-notice></div>
              }
              <ol class="m-0 list-none p-0">
                @for (e of history; track e.id) {
                  @let ev = describe(e);
                  <li class="flex gap-4 border-b border-line px-5 py-3 last:border-b-0">
                    <time class="tabular w-28 shrink-0 text-[13px] text-ink-muted" [attr.datetime]="e.createdAt">{{ i.dt(e.createdAt) }}</time>
                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="font-semibold" [class.text-urgent]="ev.urgent">{{ ev.title }}</span>
                        <span class="chip">{{ e.actor?.name ?? i.t('events.system') }}</span>
                      </div>
                      @if (ev.detail) {
                        <div class="text-[13px] text-ink-muted">{{ ev.detail }}</div>
                      }
                    </div>
                  </li>
                }
              </ol>
            }
          </section>
        }
      </div>
    } @else {
      <nv-page-header [title]="i.t('history.title')" [subtitle]="i.t('common.loading')" />
    }
  `,
})
export class LeadPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly s = inject(Session);
  readonly id = input.required<string>();
  protected readonly q = query(() => ['lead', this.id()], () => api.leads.get(this.id()));
  private readonly rules = query(() => ['rules'], () => api.settings.rules());
  private readonly mover = inject(MoveLeadDialog);
  /** Moving is a manager's job; Operations and Admin can read the history but have nobody to move it to. */
  /** Not interested and Not reachable leads are recycled instead: a plain move would keep the status and start a clock. */
  protected readonly canMove = computed(() => {
    const l = this.q.data();
    return !!l && !RECYCLABLE_STATUSES.includes(l.status) && this.s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER');
  });
  protected readonly canRecycle = computed(() => {
    const l = this.q.data();
    return !!l && RECYCLABLE_STATUSES.includes(l.status) && this.s.has('CEO', ...(this.rules.data()?.recycleRoles ?? []));
  });
  /** The lead carries its newest 50 events; "Show older" adds earlier pages on top, oldest first. */
  private readonly older = signal<LeadEvent[]>([]);
  private readonly moreCursor = signal<string | null | undefined>(undefined);
  protected readonly loadingOlder = signal(false);
  protected readonly olderError = signal<string | null>(null);
  protected readonly olderCursor = computed(() => (this.moreCursor() === undefined ? (this.q.data()?.historyOlder ?? null) : this.moreCursor()));
  protected readonly allHistory = computed(() => {
    const newest = this.q.data()?.history ?? [];
    const ids = new Set(newest.map((e) => e.id));
    return [...this.older().filter((e) => !ids.has(e.id)), ...newest];
  });
  constructor() {
    // Another lead: start again from its newest page.
    effect(() => {
      this.id();
      this.older.set([]);
      this.moreCursor.set(undefined);
      this.olderError.set(null);
    });
  }
  protected async showOlder() {
    const cursor = this.olderCursor();
    if (!cursor || this.loadingOlder()) return;
    const id = this.id();
    this.loadingOlder.set(true);
    this.olderError.set(null);
    try {
      const page = await api.leads.history(id, cursor);
      if (id !== this.id()) return;
      this.older.update((xs) => [...page.items, ...xs]);
      this.moreCursor.set(page.nextCursor);
    } catch (e) {
      this.olderError.set(errorMessage(e));
    } finally {
      this.loadingOlder.set(false);
    }
  }
  protected readonly path = computed(() => this.allHistory().filter((e) => PATH_EVENTS.includes(e.type)));
  protected readonly info = computed<Array<[string, string]>>(() => {
    const l = this.q.data();
    if (!l) return [];
    const t = this.i.t;
    return [
      [t('leads.budget'), this.txt.budget(l)],
      [t('common.source'), this.txt.source(l)],
      [t('leads.project'), l.project ?? '—'],
      [t('leads.developer'), l.developer ?? '—'],
      [t('leads.roomsBaths'), `${l.rooms ?? '—'}, ${l.bathrooms ?? '—'}`],
      [t('common.holder'), `${l.holder?.name ?? '—'} (${t(`stages.${l.stage}`)})`],
      [t('common.team'), l.team?.name ?? '—'],
      [t('common.salesManager'), l.salesManager?.name ?? '—'],
    ];
  });

  /** Move or Recycle open the same popup used everywhere; the page stays and refreshes. */
  protected toggle(p: 'move' | 'recycle') {
    const l = this.q.data();
    if (l) void this.mover.open(l, p);
  }
  protected str = (v: unknown) => String(v ?? '');

  protected describe(e: LeadEvent) {
    const t = this.i.t;
    const d = e.data as Record<string, string | number | null | string[] | undefined>;
    const title = t(`events.${e.type}`, {
      to: String(d['toName'] ?? ''),
      n: Number(d['minutes'] ?? 15),
      action: d['action'] ? t(`actions.${d['action']}`) : '',
      code: String(d['code'] ?? ''),
      status: d['to'] ? t(`propStatus.${d['to']}`) : '',
    });
    const detail = [
      d['reason'] as string | undefined,
      d['note'] as string | undefined,
      d['callbackAt'] ? `${t('leads.callbackDate')}: ${this.i.dt(String(d['callbackAt']))}` : undefined,
      d['minutesToAction'] != null ? this.i.dur(Number(d['minutesToAction'])) : undefined,
      e.type === 'CLOCK_EXPIRED' && d['holderName'] ? `${t('common.holder')}: ${d['holderName']}` : undefined,
      Array.isArray(d['alerted']) ? (d['alerted'] as string[]).map((r) => t(`roles.${r}`)).join(', ') : undefined,
    ].filter(Boolean);
    return { title, detail: detail.join(' · '), urgent: e.type === 'CLOCK_EXPIRED' || e.type === 'AUTO_SWITCHED' };
  }
}
