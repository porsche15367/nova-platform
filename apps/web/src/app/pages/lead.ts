import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtDay, RECYCLABLE_STATUSES, REFERRAL_EDITORS, type CampaignOption, type LeadEvent, type MeetingPlace } from '@nova/shared';
import { api, errorMessage, query, QueryRegistry } from '../core/api';
import { en } from '../core/dict';
import { I18n } from '../core/i18n';
import { Session } from '../core/session';
import { campaignError } from '../ui/campaign-dialog';
import { CampaignPicker } from '../ui/campaign-picker';
import { Flash } from '../ui/flash';
import { LeadText, ResponseClock } from '../ui/lead-bits';
import { MoveLeadDialog } from '../ui/move-lead-dialog';
import { MatchingUnits } from '../ui/matching-units';
import { NO_REFERRER, referrerDraft, ReferrerField, referrerError, referrerInput, referrerProblem, type ReferrerDraft } from '../ui/referrer-field';
import { ReservationEnd } from '../ui/reservation-bits';
import { Empty, Notice, OutcomeBadge, PageHeader, PanelTitle } from '../ui/ui';

const PATH_EVENTS = ['CREATED', 'ASSIGNED', 'MOVED', 'AUTO_SWITCHED', 'RECYCLED'];

/** One lead with its whole lifecycle. Salesmen get the details only: the API leaves history out for them. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CampaignPicker, Empty, MatchingUnits, Notice, OutcomeBadge, PageHeader, PanelTitle, ReferrerField, ReservationEnd, ResponseClock],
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
            @if (l.campaign !== undefined) {
              <div>
                <dt class="text-[13px] text-ink-muted">{{ i.t('campaigns.campaign') }}</dt>
                <dd class="m-0 font-semibold">
                  {{ l.campaign?.name ?? i.t('campaigns.none') }}
                  @if (canSetCampaign() && !changing()) {
                    <button type="button" class="link ms-1 min-h-8 text-[13px]" (click)="startCampaign()">{{ i.t('campaigns.change') }}</button>
                  }
                </dd>
              </div>
            }
            @if (l.referrer !== undefined && (l.referrer || l.source === 'REFERRAL')) {
              <div>
                <dt class="text-[13px] text-ink-muted">{{ i.t('refer.title') }}</dt>
                <dd class="m-0 font-semibold">
                  @if (l.referrer; as r) {
                    {{ r.name }}
                    <span class="block text-[13px] font-normal text-ink-muted">{{ i.t('refer.kinds.' + r.kind) }}@if (r.phone) { · <bdi dir="ltr">{{ r.phone }}</bdi> }</span>
                  } @else {
                    {{ i.t('refer.none') }}
                  }
                  @if (canSetReferrer() && !referring()) {
                    <button type="button" class="link min-h-8 text-[13px]" (click)="startReferrer()">{{ i.t(l.referrer ? 'refer.change' : 'refer.add') }}</button>
                  }
                </dd>
              </div>
            }
          </dl>
          @if (referring()) {
            <form class="flex flex-col gap-3 rounded-lg border border-line p-4" (submit)="$event.preventDefault(); saveReferrer()">
              <nv-referrer-field [legend]="i.t('refer.changeTitle')" [(value)]="referrer" />
              <p class="m-0 text-[13px] text-ink-muted">{{ i.t('refer.note') }}</p>
              @if (referrerMsg()) {
                <nv-notice tone="error">{{ referrerMsg() }}</nv-notice>
              }
              <div class="flex gap-2">
                <button type="submit" class="btn btn-primary" [disabled]="saving()">{{ i.t('common.save') }}</button>
                <button type="button" class="btn btn-ghost" (click)="referring.set(false)">{{ i.t('common.cancel') }}</button>
              </div>
            </form>
          }
          @for (r of l.reservations; track r.dealId) {
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-line px-4 py-3">
              <span class="font-semibold">{{ i.t('reserve.title') }} · <bdi>{{ r.unit }}</bdi></span>
              @if (r.project) {
                <span class="text-ink-muted">{{ r.project }}</span>
              }
              <nv-reservation-end class="ms-auto" [dealId]="r.dealId" [unit]="r.unit" [expiresOn]="r.expiresOn" [canExtend]="r.canExtend" />
            </div>
          }
          @if (changing()) {
            <form class="flex flex-col gap-3 rounded-lg border border-line p-4" (submit)="$event.preventDefault(); saveCampaign()">
              <h3 class="m-0 text-sm font-semibold">{{ i.t('campaigns.changeTitle') }}</h3>
              <nv-campaign-picker [optional]="l.kind === 'COLD'" [(value)]="campaign" />
              <p class="m-0 text-[13px] text-ink-muted">{{ i.t('campaigns.changeNote') }}</p>
              @if (campaignMsg()) {
                <nv-notice tone="error">{{ campaignMsg() }}</nv-notice>
              }
              <div class="flex gap-2">
                <button type="submit" class="btn btn-primary" [disabled]="saving() || (!campaign() && l.kind !== 'COLD')">{{ i.t('common.save') }}</button>
                <button type="button" class="btn btn-ghost" (click)="changing.set(false)">{{ i.t('common.cancel') }}</button>
              </div>
            </form>
          }
          @if (l.note) {
            <p class="m-0 text-ink-muted">{{ l.note }}</p>
          }
          <nv-matching-units [lead]="l" [share]="l.holder?.id === me()" />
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
  /** The people who run campaigns correct a lead's campaign; everyone else just reads it. */
  protected readonly canSetCampaign = computed(() => this.s.has('CEO', 'GM', 'OPERATIONS', 'ADMIN'));
  private readonly registry = inject(QueryRegistry);
  private readonly flash = inject(Flash);
  protected readonly changing = signal(false);
  protected readonly campaign = signal<CampaignOption | null>(null);
  protected readonly campaignMsg = signal('');
  protected readonly saving = signal(false);
  protected startCampaign() {
    const l = this.q.data();
    this.campaign.set(l?.campaign ? { ...l.campaign, channel: l.source, status: 'ACTIVE' } : null);
    this.campaignMsg.set('');
    this.changing.set(true);
  }
  protected async saveCampaign() {
    this.saving.set(true);
    this.campaignMsg.set('');
    try {
      await api.leads.setCampaign(this.id(), this.campaign()?.id ?? null);
      this.changing.set(false);
      this.registry.invalidate('lead', 'leads', 'campaigns');
      this.flash.show(this.i.t('campaigns.changed'));
    } catch (e) {
      this.campaignMsg.set(campaignError(this.i, e));
    } finally {
      this.saving.set(false);
    }
  }
  protected readonly me = computed(() => this.s.me()?.id);
  protected readonly canSetReferrer = computed(() => this.s.has(...REFERRAL_EDITORS));
  protected readonly referring = signal(false);
  protected readonly referrer = signal<ReferrerDraft>(NO_REFERRER);
  protected readonly referrerMsg = signal('');
  protected startReferrer() {
    this.referrer.set(referrerDraft(this.q.data()?.referrer));
    this.referrerMsg.set('');
    this.referring.set(true);
  }
  protected async saveReferrer() {
    const problem = referrerProblem(this.i, this.referrer());
    if (problem) return this.referrerMsg.set(problem);
    this.saving.set(true);
    this.referrerMsg.set('');
    try {
      const next = referrerInput(this.referrer());
      await api.leads.setReferrer(this.id(), next);
      this.referring.set(false);
      this.registry.invalidate('lead');
      this.flash.show(this.i.t(next ? 'refer.saved' : 'refer.removed'));
    } catch (e) {
      this.referrerMsg.set(referrerError(this.i, e));
    } finally {
      this.saving.set(false);
    }
  }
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
      this.changing.set(false);
      this.referring.set(false);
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
      ...this.txt.progress(l),
    ];
  });

  /** Move or Recycle open the same popup used everywhere; the page stays and refreshes. */
  protected toggle(p: 'move' | 'recycle') {
    const l = this.q.data();
    if (l) void this.mover.open(l, p);
  }
  protected str = (v: unknown) => String(v ?? '');

  /** Reasons Nova writes itself are saved in English; everything else is as the manager typed it. */
  private reason(r: string | undefined) {
    if (!r || this.i.locale === 'en') return r;
    const key = Object.entries(en.history.system).find(([, v]) => v === r)?.[0];
    return key ? this.i.t(`history.system.${key}`) : r;
  }

  protected describe(e: LeadEvent) {
    const t = this.i.t;
    const d = e.data as Record<string, string | number | null | string[] | undefined>;
    // Extending says the new last day, ending says the one that passed.
    const day = (d['to'] ?? d['day']) as string | undefined;
    const title = t(e.type === 'REFERRAL_CHANGED' && !d['to'] ? 'events.REFERRAL_CLEARED' : `events.${e.type}`, {
      to: String(d['toName'] ?? ''),
      n: Number(d['minutes'] ?? 15),
      action: d['action'] ? t(`actions.${d['action']}`) : '',
      code: String(d['code'] ?? ''),
      status: e.type === 'UNIT_RELEASED' && d['to'] ? t(`propStatus.${d['to']}`) : '',
      campaign: String(d['to'] ?? t('campaigns.none')),
      name: String(d['to'] ?? ''),
      unit: String(d['unit'] ?? ''),
      day: e.type.startsWith('RESERVATION_') && day ? fmtDay(day, this.i.locale) : '',
    });
    const detail = [
      // What came of the meeting booked before, then what was planned or decided now.
      d['meetingResult'] ? t(`meetings.result.${d['meetingResult']}`) : undefined,
      e.type === 'ACTION' && d['meetingAt'] ? `${t('meetings.meeting')}: ${this.txt.meeting({ meetingAt: String(d['meetingAt']), meetingPlace: (d['meetingPlace'] ?? null) as MeetingPlace | null })}` : undefined,
      d['lostReason'] ? t(`lost.reasons.${d['lostReason']}`) : undefined,
      d['attempt'] ? t('history.attempt', { n: Number(d['attempt']) }) : undefined,
      e.type === 'CAMPAIGN_CHANGED' ? t('history.was', { name: String(d['from'] ?? t('campaigns.none')) }) : undefined,
      e.type === 'REFERRAL_CHANGED' && d['from'] ? t('history.was', { name: String(d['from']) }) : undefined,
      e.type === 'DEAL_CREATED' && d['percent'] ? t(Number(d['percent']) < 0 ? 'gap.below' : 'gap.above', { n: Math.abs(Number(d['percent'])) }) : undefined,
      this.reason(d['reason'] as string | undefined),
      d['note'] as string | undefined,
      d['callbackAt'] ? `${t('leads.callbackDate')}: ${this.i.dt(String(d['callbackAt']))}` : undefined,
      d['minutesToAction'] != null ? this.i.dur(Number(d['minutesToAction'])) : undefined,
      e.type === 'CLOCK_EXPIRED' && d['holderName'] ? `${t('common.holder')}: ${d['holderName']}` : undefined,
      Array.isArray(d['alerted']) ? (d['alerted'] as string[]).map((r) => t(`roles.${r}`)).join(', ') : undefined,
    ].filter(Boolean);
    return { title, detail: detail.join(' · '), urgent: e.type === 'CLOCK_EXPIRED' || e.type === 'AUTO_SWITCHED' };
  }
}
