import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import type { LeadSummary, UnitMatch } from '@nova/shared';
import { api, query } from '../core/api';
import { I18n } from '../core/i18n';
import { Session } from '../core/session';
import { whatsappAnchor, whatsappLink } from '../core/whatsapp';
import { Icon } from './icons';
import { PropertyDetails, unitMessage } from './property-details';

/** How many units show at first, and after each "Show more". */
const STEPS = [3, 10, 50];
/** Nobody is looking for a unit any more. */
const OVER: LeadSummary['status'][] = ['DONE_DEAL', 'NOT_INTERESTED'];

/** Available units that suit what the lead's client asked for, ready to open or send to them. */
@Component({
  selector: 'nv-matching-units',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'block', '[class.hidden]': 'hidden()' },
  template: `
    @if (!hidden()) {
      <div class="mb-2 flex flex-wrap items-baseline gap-x-2">
        <h3 class="m-0 text-sm font-semibold">{{ i.t('match.title') }}</h3>
        @if (q.data()?.total; as n) {
          <span class="text-[13px] text-ink-muted">{{ n === 1 ? i.t('match.one') : i.t('match.count', { n }) }}</span>
        }
      </div>
      @if (q.error() && !q.data()) {
        <p class="m-0 text-[13px] text-ink-muted">{{ i.t('match.failed') }} <button type="button" class="link min-h-8" (click)="q.reload()">{{ i.t('match.retry') }}</button></p>
      } @else if (!q.data()) {
        <div class="h-14 animate-pulse rounded-lg bg-sunken" role="status" [attr.aria-label]="i.t('common.loading')"></div>
      } @else if (!q.data()!.items.length) {
        <p class="m-0 text-[13px] text-ink-muted">{{ i.t(q.data()!.noDetails ? 'match.noDetails' : 'match.none') }}</p>
      } @else {
        <ul class="m-0 list-none rounded-lg border border-line p-0">
          @for (u of q.data()!.items; track u.id) {
            <li class="flex items-center gap-2 border-b border-line py-2 ps-3 pe-2 last:border-b-0">
              <button type="button" class="min-h-11 min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-start text-ink" [attr.aria-label]="i.t('inv.detailsOf', { code: u.code })" (click)="open(u)">
                <span class="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span class="min-w-0 truncate font-semibold hover:underline"><bdi>{{ u.code }}</bdi> · {{ u.projectName }}</span>
                  <span class="tabular text-sm font-semibold whitespace-nowrap">{{ u.price > 0 ? i.money(u.price) : i.t('inv.onRequest') }}</span>
                </span>
                <span class="block truncate text-[13px] text-ink-muted">{{ line(u) }}</span>
                @if (why(u); as chips) {
                  <span class="mt-1 flex flex-wrap gap-1">
                    @for (c of chips; track c.key) {
                      <span class="chip" [class]="c.good ? 'bg-positive-soft! text-positive!' : ''">{{ i.t('match.' + c.key) }}</span>
                    }
                  </span>
                }
              </button>
              @if (share()) {
                <a [href]="wa(u)" [target]="waA.target" [attr.rel]="waA.rel" class="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-[#1f8a4c] hover:bg-sunken" [title]="i.t('match.share')" [attr.aria-label]="i.t('match.shareName', { code: u.code, name: lead().client.name })"><nv-icon name="message" /></a>
              }
            </li>
          }
        </ul>
        @if (q.data()!.total > q.data()!.items.length && step() < last) {
          <button type="button" class="btn btn-ghost btn-sm mt-1" [disabled]="q.loading()" (click)="step.set(step() + 1)">{{ i.t('match.more') }}</button>
        }
      }
    }
  `,
})
export class MatchingUnits {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  private readonly details = inject(PropertyDetails);
  readonly lead = input.required<LeadSummary>();
  /** WhatsApp to the client, for the salesman who talks to them. */
  readonly share = input(false);
  protected readonly last = STEPS.length - 1;
  protected readonly step = signal(0);
  protected readonly hidden = computed(() => OVER.includes(this.lead().status));
  protected readonly q = query(
    () => (this.hidden() ? null : ['matches', this.lead().id, STEPS[this.step()]]),
    ([, id, limit]) => api.inventory.matches(String(id), Number(limit)),
  );
  protected readonly waA = whatsappAnchor();

  constructor() {
    // Another lead in the same drawer: start short again, and don't show the last one's units while loading.
    let shown = '';
    effect(() => {
      const id = this.lead().id;
      if (shown && shown !== id) {
        this.step.set(0);
        this.q.set(undefined as never);
      }
      shown = id;
    });
  }

  protected line(u: UnitMatch) {
    return [
      this.i.t('types.' + u.propertyType),
      u.rooms ? (u.rooms === 1 ? this.i.t('match.oneRoom') : this.i.t('match.rooms', { n: u.rooms })) : '',
      u.areaSqm ? `${this.i.num(u.areaSqm)} ${this.i.t('inv.sqm')}` : '',
      u.developerName,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  /** Why it is on the list, where that isn't plain from the line above. */
  protected why(u: UnitMatch) {
    const out: Array<{ key: string; good: boolean }> = [];
    if (u.sameProject) out.push({ key: 'sameProject', good: true });
    else if (u.sameDeveloper) out.push({ key: 'sameDeveloper', good: true });
    if (u.budget === 'OVER') out.push({ key: 'over', good: false });
    if (u.budget === 'UNDER') out.push({ key: 'under', good: false });
    return out.length ? out : null;
  }
  protected wa = (u: UnitMatch) => whatsappLink({ phone: this.lead().client.phone, text: unitMessage(this.i, u, null) });

  protected async open(u: UnitMatch) {
    // The project's own facts are a nicety: the unit still opens when they can't be read.
    const project = await api.inventory.projects({ id: u.projectId }).then((p) => p.items[0] ?? null, () => null);
    if ((await this.details.show(u, project, false)) === undefined) return;
  }
}
