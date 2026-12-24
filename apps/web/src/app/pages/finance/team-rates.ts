import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtPercent, type RateChange, type ShareRole } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { Session } from '../../core/session';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';
import { COMMISSION_KEYS } from './commissions';
import { RateForm, type RateTarget } from './rate-form';

/** What the team earns of Nova's commission: the CEO sets it, the GM asks, and the accountant reads it. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, Notice, RateForm],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/commissions" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">{{ i.t('fin.com.team.title') }}</h2>
    </div>
    <p class="m-0 text-ink-muted">{{ i.t('fin.com.team.hint') }}</p>
    @if (error()) {
      <nv-notice tone="error">{{ error() }}</nv-notice>
    }
    @if (q.error() && !q.data()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (q.data(); as r) {
      @if (r.pending.length) {
        <section class="panel overflow-hidden">
          <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.com.team.pending') }}</h3>
          <ul class="m-0 list-none p-0">
            @for (c of r.pending; track c.id) {
              <li class="flex flex-wrap items-start gap-x-6 gap-y-3 border-t border-line px-5 py-3">
                <span class="min-w-0 flex-[1_1_280px]">
                  <span class="block font-semibold"><bdi>{{ who(c) }}</bdi></span>
                  <span class="block">{{ move(c) }}</span>
                  <span class="block text-[13px]"><bdi>{{ c.reason }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted">{{ scope(c) }} · {{ i.t('fin.com.team.by', { name: c.proposedByName, at: i.dt(c.proposedAt) }) }}</span>
                </span>
                @if (ceo) {
                  <span class="flex gap-2">
                    <button type="button" class="btn btn-sm btn-primary" [disabled]="busy()" (click)="decide(c, true)">{{ i.t('fin.com.team.approve') }}</button>
                    <button type="button" class="btn btn-sm btn-secondary" [disabled]="busy()" (click)="decide(c, false)">{{ i.t('fin.com.team.reject') }}</button>
                  </span>
                }
              </li>
            }
          </ul>
        </section>
      }
      <section class="panel overflow-hidden">
        <h3 class="m-0 px-5 pt-3 text-base font-semibold">{{ i.t('fin.com.team.roles') }}</h3>
        <p class="m-0 px-5 pb-3 text-[13px] text-ink-muted">{{ i.t('fin.com.team.zeroHint') }}</p>
        <ul class="m-0 list-none p-0">
          @for (x of r.roles; track x.role) {
            <li class="flex flex-col gap-3 border-t border-line px-5 py-3">
              <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
                <span class="min-w-0 flex-[1_1_200px]"><span class="block font-medium">{{ i.t('roles.' + x.role) }}</span>
                  @if (x.startsOn) {
                    <span class="block text-[13px] text-ink-muted">{{ i.t('fin.com.team.since', { day: b.day(x.startsOn) }) }}</span>
                  }
                </span>
                @if (x.percent === null) {
                  <span class="text-ink-muted">{{ i.t('fin.com.team.notSet') }}</span>
                } @else {
                  <b class="tabular"><bdi dir="ltr">{{ pct(x.percent) }}%</bdi></b>
                }
                @if (canAsk) {
                  <button type="button" class="btn btn-sm btn-secondary" (click)="start({ role: x.role }, x.percent)">{{ i.t(x.percent === null ? 'fin.com.team.set' : 'fin.com.team.change') }}</button>
                }
              </div>
              @if (open()?.role === x.role) {
                <nv-rate-form [target]="open()!" [now]="now()" (done)="saved($event)" (cancel)="open.set(null)" />
              }
            </li>
          }
        </ul>
      </section>
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap items-center gap-3 px-5 py-3">
          <h3 class="m-0 text-base font-semibold">{{ i.t('fin.com.team.people') }}</h3>
          @if (canAsk) {
            <button type="button" class="btn btn-sm btn-secondary ms-auto" (click)="start({ people: true }, null)">{{ i.t('fin.com.team.add') }}</button>
          }
        </div>
        @if (open()?.people) {
          <nv-rate-form class="mx-5 mb-4" [target]="open()!" [now]="null" [everyone]="r.everyone" (done)="saved($event)" (cancel)="open.set(null)" />
        }
        <ul class="m-0 list-none p-0">
          @for (p of r.people; track p.id) {
            <li class="flex flex-col gap-3 border-t border-line px-5 py-3">
              <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
                <span class="min-w-0 flex-[1_1_200px]"><span class="block font-medium"><bdi>{{ p.name }}</bdi></span><span class="block text-[13px] text-ink-muted">{{ i.t('fin.com.team.since', { day: b.day(p.startsOn) }) }}</span></span>
                <b class="tabular"><bdi dir="ltr">{{ pct(p.percent) }}%</bdi></b>
                @if (canAsk) {
                  <span class="flex gap-2">
                    <button type="button" class="btn btn-sm btn-secondary" (click)="start({ userId: p.id }, p.percent)">{{ i.t('fin.com.team.change') }}</button>
                    <button type="button" class="btn btn-sm btn-ghost" (click)="start({ userId: p.id, back: true }, p.percent)">{{ i.t('fin.com.team.back') }}</button>
                  </span>
                }
              </div>
              @if (open()?.userId === p.id) {
                <nv-rate-form [target]="open()!" [now]="now()" (done)="saved($event)" (cancel)="open.set(null)" />
              }
            </li>
          } @empty {
            <li class="border-t border-line px-5 py-3 text-ink-muted">{{ i.t('fin.com.team.noPeople') }}</li>
          }
        </ul>
      </section>
      <section class="panel overflow-hidden">
        <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.com.team.history') }}</h3>
        <ul class="m-0 list-none p-0">
          @for (c of r.history; track c.id) {
            <li class="border-t border-line px-5 py-3">
              <div><b class="font-medium"><bdi>{{ who(c) }}</bdi></b> · {{ move(c) }}</div>
              <div class="text-[13px]"><bdi>{{ c.reason }}</bdi></div>
              <div class="text-[13px] text-ink-muted">{{ scope(c) }} · {{ i.t('fin.com.team.decided', { status: i.t('fin.com.team.status.' + c.status), name: c.decidedByName!, at: i.dt(c.decidedAt!) }) }}</div>
            </li>
          } @empty {
            <li class="border-t border-line px-5 py-3 text-ink-muted">{{ i.t('fin.com.team.noHistory') }}</li>
          }
        </ul>
      </section>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class TeamRatesPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly s = inject(Session);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly pct = fmtPercent;
  protected readonly ceo = this.s.has('CEO');
  protected readonly canAsk = this.s.has('CEO', 'GM');
  protected readonly q = query(() => ['fin-team-rates'], () => api.finance.teamRates());
  protected readonly open = signal<RateTarget | null>(null);
  protected readonly now = signal<number | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected who = (c: RateChange) => (c.role ? this.i.t(`roles.${c.role satisfies ShareRole}`) : c.person!.name);
  private readonly shown = computed(() => (p: number | null) => (p === null ? this.i.t('fin.com.team.usual') : `\u2066${fmtPercent(p)}%\u2069`));
  protected move(c: RateChange): string {
    const was = c.was === null && c.role ? this.i.t('fin.com.team.notSet') : this.shown()(c.was);
    return this.i.t('fin.com.team.wasNow', { was: this.i.locale === 'ar' ? was : was[0].toLowerCase() + was.slice(1), now: this.shown()(c.percent) });
  }
  protected scope = (c: RateChange) => (c.deal ? this.i.t('fin.com.team.onDeal', { unit: c.deal.unit, client: c.deal.clientName }) : this.i.t('fin.com.team.since', { day: this.b.day(c.startsOn!) }));

  protected start(t: RateTarget, now: number | null) {
    this.now.set(now);
    this.open.set(t);
  }
  protected saved(status: string) {
    this.open.set(null);
    this.flash.show(this.i.t(status === 'PENDING' ? 'fin.com.team.asked' : 'fin.com.team.saved'));
  }
  protected async decide(c: RateChange, approve: boolean) {
    this.busy.set(true);
    this.error.set('');
    try {
      await api.finance.decideRate(c.id, approve);
      this.flash.show(this.i.t(approve ? 'fin.com.team.approved' : 'fin.com.team.rejected'));
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.registry.invalidate(...COMMISSION_KEYS);
      this.busy.set(false);
    }
  }
}
