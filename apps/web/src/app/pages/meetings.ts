import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { MEETING_WINDOWS, type LeadSummary, type MeetingWindow } from '@nova/shared';
import { api, pagedQuery, query } from '../core/api';
import { I18n } from '../core/i18n';
import { Session } from '../core/session';
import { Flash } from '../ui/flash';
import { Icon } from '../ui/icons';
import { LeadText } from '../ui/lead-bits';
import { LoadMore } from '../ui/paging';
import { RecordOutcome } from '../ui/record-outcome';
import { Empty, PageHeader } from '../ui/ui';

/** Booked meetings: a salesman's own, or everyone's below a manager. Past ones wait here until their result is recorded. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, LoadMore, PageHeader, RecordOutcome],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('meetings.title')" [subtitle]="i.t('meetings.subtitle')" />
    <section class="panel overflow-hidden">
      <div role="radiogroup" [attr.aria-label]="i.t('meetings.title')" class="nv-chips flex overflow-x-auto border-b border-line px-2">
        @for (w of windows; track w) {
          @let n = counts.data()?.[w] ?? 0;
          <button type="button" role="radio" [attr.aria-checked]="when() === w" (click)="show(w)" class="nv-tab" [class]="when() === w ? 'border-action text-ink' : 'border-transparent text-ink-muted hover:text-ink'">
            {{ i.t('meetings.when.' + w) }}<span class="tabular rounded-full px-1.5 py-px text-xs font-semibold" [class]="w === 'LATE' && n ? 'bg-clock-soft text-clock-ink' : 'bg-sunken text-ink-muted'">{{ n }}</span>
          </button>
        }
      </div>
      @if (q.error() && !q.data()) {
        <nv-empty>{{ i.t('common.error') }}</nv-empty>
      } @else if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!q.data()!.length) {
        <nv-empty>{{ i.t('meetings.empty.' + when()) }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (l of q.data(); track l.id) {
            <li class="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-5 py-3 last:border-b-0">
              <div class="w-44 shrink-0">
                <time class="block font-semibold" [attr.datetime]="l.meetingAt">{{ i.dt(l.meetingAt) }}</time>
                @if (l.meetingPlace) {
                  <span class="block text-[13px] text-ink-muted">{{ i.t('meetings.places.' + l.meetingPlace) }}</span>
                }
              </div>
              <div class="min-w-0 flex-[1_1_200px]">
                <a [routerLink]="link(l).path" [queryParams]="link(l).params" class="block truncate font-semibold text-action">{{ l.client.name }}</a>
                <span class="block truncate text-[13px] text-ink-muted">{{ txt.want(l) }}</span>
              </div>
              @if (!own(l)) {
                <div class="min-w-0 flex-[0_1_180px] text-[13px]">
                  <span class="block truncate font-medium">{{ l.holder?.name ?? '—' }}</span>
                  <span class="block truncate text-ink-muted">{{ l.team?.name }}</span>
                </div>
              }
              <div class="flex items-center gap-2 max-sm:w-full">
                <a [href]="'tel:' + l.client.phone.replaceAll(' ', '')" class="btn btn-secondary whitespace-nowrap max-sm:h-11 max-sm:flex-1 max-sm:px-2" [attr.aria-label]="i.t('leads.callName', { name: l.client.name })"><nv-icon name="phone" [size]="16" /><bdi dir="ltr">{{ l.client.phone }}</bdi></a>
                @if (own(l)) {
                  <button type="button" class="btn btn-primary whitespace-nowrap max-sm:h-11 max-sm:flex-1 max-sm:px-2" (click)="record.set(l)">{{ i.t(when() === 'LATE' ? 'meetings.record' : 'leads.record') }}</button>
                }
              </div>
            </li>
          }
        </ul>
        <nv-load-more class="border-t border-line" [shown]="q.data()!.length" [total]="counts.data()?.[when()] ?? null" [hasMore]="q.hasMore()" [loading]="q.loadingMore()" (more)="q.loadMore()" />
      }
    </section>
    @if (record(); as r) {
      <nv-record-outcome [lead]="r" (saved)="saved($event)" (closed)="record.set(null)" />
    }
  `,
})
export class MeetingsPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly s = inject(Session);
  private readonly flash = inject(Flash);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly windows = MEETING_WINDOWS;
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  /** In the URL, so Back from a lead returns to the same list. */
  protected readonly when = computed<MeetingWindow>(() => MEETING_WINDOWS.find((w) => w === this.params().get('when')) ?? 'TODAY');
  protected readonly counts = query(() => ['leads', 'meeting-counts'], () => api.leads.meetingCounts(), { refreshMs: 60_000 });
  protected readonly q = pagedQuery(
    () => ['leads', 'meetings', this.when()],
    (_k, cursor) => api.leads.list({ view: 'meetings', when: this.when(), cursor }),
    { refreshMs: 60_000 },
  );
  protected readonly record = signal<LeadSummary | null>(null);
  /** The holder records what happened; a manager looking at the team's meetings only follows them. */
  protected own = (l: LeadSummary) => l.holder?.id === this.s.me()?.id;
  protected link(l: LeadSummary): { path: string[]; params: Record<string, string> } {
    return this.own(l) && this.s.has('SALESMAN') ? { path: ['/leads'], params: { lead: l.id } } : { path: ['/lead', l.id], params: {} };
  }
  protected show(w: MeetingWindow) {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { when: w === 'TODAY' ? null : w }, replaceUrl: true });
  }
  protected saved(text: string) {
    this.record.set(null);
    this.flash.show(text);
  }
}
