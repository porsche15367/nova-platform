import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { fmtTime, fmtWeekday, type LeadSummary } from '@nova/shared';
import { api, query } from '../core/api';
import { I18n } from '../core/i18n';
import { Session } from '../core/session';
import { whatsappAnchor, whatsappLink } from '../core/whatsapp';
import { Flash } from '../ui/flash';
import { Icon } from '../ui/icons';
import { LeadText } from '../ui/lead-bits';
import { RecordOutcome } from '../ui/record-outcome';
import { Empty, PageHeader } from '../ui/ui';

/** A day's callbacks and meetings in one list: a salesman's own, or the team's for a manager. Today opens with what is late. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, RouterLink, Empty, Icon, PageHeader, RecordOutcome],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('agenda.title')" [subtitle]="i.t('agenda.subtitle')" />
    <section class="panel overflow-hidden">
      @let a = q.data();
      <div role="radiogroup" [attr.aria-label]="i.t('agenda.pickDay')" class="nv-chips flex overflow-x-auto border-b border-line px-2">
        @for (d of a?.days ?? []; track d.day; let first = $first) {
          <button type="button" role="radio" [attr.aria-checked]="a!.day === d.day" (click)="show(d.day, first)" class="nv-tab" [class]="a!.day === d.day ? 'border-action text-ink' : 'border-transparent text-ink-muted hover:text-ink'">
            {{ first ? i.t('common.today') : dayName(d.day) }}<span class="tabular rounded-full px-1.5 py-px text-xs font-semibold" [class]="first && a!.lateTotal ? 'bg-clock-soft text-clock-ink' : 'bg-sunken text-ink-muted'">{{ d.n }}</span>
          </button>
        } @empty {
          <span class="h-11"></span>
        }
      </div>
      @if (q.error() && !a) {
        <nv-empty>{{ i.t('common.error') }}</nv-empty>
      } @else if (!a) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        @if (a.late.length) {
          <h2 class="m-0 border-b border-line bg-clock-soft px-5 py-2 text-sm font-semibold text-clock-ink">{{ i.t('agenda.late') }} · {{ a.lateTotal }} <span class="font-normal">{{ i.t('agenda.lateHint') }}</span></h2>
          <ng-container [ngTemplateOutlet]="rows" [ngTemplateOutletContext]="{ $implicit: a.late, late: true }" />
          @if (a.lateTotal > a.late.length) {
            <p class="m-0 border-t border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('agenda.capped', { n: a.late.length, total: a.lateTotal }) }}</p>
          }
          @if (a.items.length) {
            <h2 class="m-0 border-y border-line bg-sunken px-5 py-2 text-sm font-semibold">{{ i.t('agenda.planned') }} · {{ a.total }}</h2>
          }
        }
        @if (a.items.length) {
          <ng-container [ngTemplateOutlet]="rows" [ngTemplateOutletContext]="{ $implicit: a.items, late: false }" />
          @if (a.total > a.items.length) {
            <p class="m-0 border-t border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('agenda.capped', { n: a.items.length, total: a.total }) }}</p>
          }
        } @else {
          <nv-empty>{{ i.t(a.late.length ? 'agenda.empty' : a.day === a.today ? 'agenda.free' : 'agenda.emptyDay') }}</nv-empty>
        }
      }
    </section>
    <ng-template #rows let-list let-late="late">
      <ul class="m-0 list-none p-0">
        @for (l of list; track l.id) {
          @let meeting = l.status === 'MEETING';
          @let at = meeting ? l.meetingAt : l.callbackAt;
          <li class="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-5 py-3 last:border-b-0">
            <div class="flex w-48 shrink-0 items-start gap-2.5">
              <span class="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg" [class]="meeting ? 'bg-action-soft text-action' : 'bg-sunken text-ink-muted'"><nv-icon [name]="meeting ? 'handshake' : 'phone'" [size]="16" /></span>
              <span class="min-w-0">
                <time class="tabular block font-semibold" [class.text-clock-ink]="late" [attr.datetime]="at">{{ late ? i.dt(at) : clock(at) }}</time>
                <span class="block text-[13px] text-ink-muted">{{ i.t(meeting ? 'agenda.meeting' : 'agenda.call') }}{{ meeting && l.meetingPlace ? ' · ' + i.t('meetings.places.' + l.meetingPlace) : '' }}</span>
              </span>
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
              @if (own(l)) {
                <a [href]="tel(l)" class="btn btn-secondary whitespace-nowrap max-sm:h-11 max-sm:flex-1 max-sm:px-2" [attr.aria-label]="i.t('leads.callName', { name: l.client.name })"><nv-icon name="phone" [size]="16" />{{ i.t('leads.call') }}</a>
                <a [href]="wa(l)" [target]="waA.target" [attr.rel]="waA.rel" [title]="waA.desktop ? i.t('leads.waWebHint') : i.t('leads.whatsapp')" class="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-[#1f8a4c] hover:bg-sunken max-sm:h-11 max-sm:w-11" [attr.aria-label]="i.t('leads.waName', { name: l.client.name })"><nv-icon name="message" /></a>
                <button type="button" class="btn btn-primary whitespace-nowrap max-sm:h-11 max-sm:flex-1 max-sm:px-2" (click)="record.set(l)">{{ i.t('leads.record') }}</button>
              }
            </div>
          </li>
        }
      </ul>
    </ng-template>
    @if (record(); as r) {
      <nv-record-outcome [lead]="r" (saved)="saved($event)" (closed)="record.set(null)" />
    }
  `,
})
export class AgendaPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly s = inject(Session);
  private readonly flash = inject(Flash);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  /** In the URL, so Back from a lead returns to the same day. Anything that isn't a day means today. */
  private readonly day = computed(() => {
    const d = this.params().get('day') ?? '';
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '';
  });
  protected readonly q = query(() => ['leads', 'agenda', this.day()], ([, , day]) => api.leads.agenda(String(day) || undefined), { refreshMs: 60_000 });
  protected readonly record = signal<LeadSummary | null>(null);
  protected readonly waA = whatsappAnchor();
  protected tel = (l: LeadSummary) => `tel:${l.client.phone.replace(/\s/g, '')}`;
  protected wa = (l: LeadSummary) => whatsappLink({ phone: l.client.phone });
  protected dayName = (day: string) => fmtWeekday(day, this.i.locale);
  protected clock = (iso: string) => fmtTime(iso, this.i.locale);
  protected own = (l: LeadSummary) => l.holder?.id === this.s.me()?.id;
  protected link(l: LeadSummary): { path: string[]; params: Record<string, string> } {
    return this.own(l) && this.s.has('SALESMAN') ? { path: ['/leads'], params: { lead: l.id } } : { path: ['/lead', l.id], params: {} };
  }
  protected show(day: string, today: boolean) {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { day: today ? null : day }, replaceUrl: true });
  }
  protected saved(text: string) {
    this.record.set(null);
    this.flash.show(text);
  }
}
