import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtEgp, fmtPercent, parseEgp, splitCommission, type CommissionPart, type CommissionState, type DealCommission } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { Session } from '../../core/session';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Empty, Notice } from '../../ui/ui';
import { Books, today } from './books';
import { amountRow, CommissionRows, partRow, readParts, type PartRow } from './commission-rows';
import { RateForm } from './rate-form';
import { COMMISSION_KEYS, partLine, partWhen } from './commissions';

/** One deal's commission: its parts, what is recorded, and what the developer paid. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CommissionRows, Empty, Icon, Notice, RateForm],
  host: { class: 'contents' },
  template: `
    @if (q.error() && !deal()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (deal(); as d) {
      <div class="flex flex-wrap items-center gap-3">
        <a routerLink="/accounting/commissions" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
        <div class="min-w-0">
          <h2 class="m-0 text-xl font-semibold"><bdi>{{ d.developer ?? i.t('fin.com.noDeveloper') }}</bdi></h2>
          <div class="text-ink-muted"><bdi>{{ d.unit }}</bdi>@if (d.project) { · <bdi>{{ d.project }}</bdi> } · <bdi>{{ d.clientName }}</bdi></div>
        </div>
      </div>
      <section class="panel flex flex-wrap gap-x-10 gap-y-3 px-5 py-4">
        <div><div class="text-[13px] text-ink-muted">{{ i.t('fin.com.price') }}</div><b class="tabular"><bdi dir="ltr">{{ egp(d.price) }}</bdi></b></div>
        <div>
          <div class="text-[13px] text-ink-muted">{{ i.t('fin.com.total') }}</div>
          <b class="tabular"><bdi dir="ltr">{{ d.amount === null ? '–' : egp(d.amount) }}</bdi></b>
        </div>
        <div><div>{{ i.t('fin.com.clientPaid', { p: paidShare(d) }) }}</div><a class="link text-[13px]" [routerLink]="['/to-collect', d.dealId]">{{ i.t('fin.com.followClient') }}</a></div>
      </section>
      @if (d.cancelled) {
        <nv-notice tone="warn">{{ i.t('fin.com.cancelled') }}</nv-notice>
      }
      @if (error()) {
        <nv-notice tone="error">{{ error() }}</nv-notice>
      }
      @if (d.parts.length) {
        <section class="panel overflow-hidden">
          <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.com.parts') }}</h3>
          <ul class="m-0 list-none p-0">
            @for (p of d.parts; track p.id) {
              <li class="flex flex-col gap-3 border-t border-line px-5 py-3">
                <div class="flex flex-wrap items-start gap-x-6 gap-y-1">
                  <span class="min-w-0 flex-[1_1_240px]">
                    <span class="block font-medium">{{ when(p) }}</span>
                    @if (p.state === 'READY' || p.state === 'EARNED') {
                      <span class="block text-[13px]" [class]="p.daysLate ? 'font-medium text-urgent' : 'text-ink-muted'">{{ line(p) }}</span>
                    }
                    @if (p.remind; as r) {
                      <span class="block text-[13px]">{{ i.t('fin.chq.remindOn', { at: i.dt(r.at), reason: r.reason }) }}</span>
                    }
                    @if (p.opening) {
                      <span class="block text-[13px] text-ink-muted">{{ i.t('fin.com.earlyChip') }}</span>
                    }
                    @if (p.vat) {
                      <span class="block text-[13px]">{{ i.t('fin.com.vat.on', { amount: egp(p.vat) }) }}</span>
                    }
                    <span class="flex flex-wrap gap-x-4">
                      @if (p.entryId) {
                        <a class="link text-[13px]" [routerLink]="['/accounting/entries', p.entryId]">{{ i.t('fin.com.openEntry') }}</a>
                      }
                      @if (p.vatEntryId) {
                        <a class="link text-[13px]" [routerLink]="['/accounting/entries', p.vatEntryId]">{{ i.t('fin.com.vat.entry') }}</a>
                      }
                    </span>
                  </span>
                  <span class="flex flex-col items-end gap-1 max-sm:items-start">
                    <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(p.amount) }}</bdi></span>
                    @if (p.vat) {
                      <span class="tabular text-[13px] text-ink-muted">{{ i.t('fin.com.vat.withVat', { amount: egp(p.amount + p.vat) }) }}</span>
                    }
                    @if (p.state === 'EARNED' && p.received) {
                      <span class="tabular text-[13px] text-ink-muted">{{ i.t('fin.com.leftOf', { left: egp(p.left), total: egp(p.amount + p.vat) }) }}</span>
                    }
                    <span class="chip" [class]="tone[p.state]">{{ i.t('fin.com.state.' + p.state) }}</span>
                  </span>
                </div>
                @if (p.share; as s) {
                  <div class="rounded-lg border border-line px-4 py-2 text-[13px]">
                    <div class="flex flex-wrap justify-between gap-x-6 gap-y-1"><b class="font-medium">{{ i.t('fin.com.team.shareOf') }}: <bdi dir="ltr" class="tabular">{{ egp(s.total) }}</bdi></b><a class="link" [routerLink]="['/accounting/entries', s.entryId]">{{ i.t('fin.com.openEntry') }}</a></div>
                    @for (m of s.people; track m.userId) {
                      <div class="flex justify-between gap-6 text-ink-muted"><span><bdi>{{ m.name }}</bdi> · <bdi dir="ltr">{{ pct(m.percent) }}%</bdi></span><bdi dir="ltr" class="tabular">{{ egp(m.amount) }}</bdi></div>
                    }
                  </div>
                }
                @if (b.canWrite() && form() !== 'parts' && open()?.id !== p.id) {
                  <div class="flex flex-wrap gap-2 empty:hidden">
                    @if (p.state === 'READY') {
                      <button type="button" class="btn btn-sm btn-primary" (click)="start(p, 'earn')">{{ i.t('fin.com.earn') }}</button>
                    }
                    @if (p.state === 'READY' || p.state === 'WAITING') {
                      <button type="button" class="btn btn-sm btn-ghost" (click)="start(p, 'early')">{{ i.t('fin.com.early') }}</button>
                    }
                    @if (p.vatMissing) {
                      <button type="button" class="btn btn-sm btn-secondary" (click)="start(p, 'vat')">{{ i.t('fin.com.vat.record') }}</button>
                    }
                    @if (canShare(p)) {
                      <button type="button" class="btn btn-sm btn-secondary" (click)="start(p, 'share')">{{ i.t('fin.com.team.record') }}</button>
                    }
                    @if (p.state === 'EARNED') {
                      <a class="btn btn-sm btn-primary" routerLink="/accounting/commissions/receive" [queryParams]="{ developer: d.developer ?? '', part: p.id }">{{ i.t('fin.com.receive') }}</a>
                      @if (p.dueDate! <= day0) {
                        <button type="button" class="btn btn-sm btn-secondary" (click)="start(p, 'later')">{{ i.t('fin.com.later') }}</button>
                      }
                    }
                    @if (p.opening) {
                      <button type="button" class="btn btn-sm btn-ghost" [disabled]="busy()" (click)="unearn(p)">{{ i.t('fin.com.unearn') }}</button>
                    }
                  </div>
                }
                @if (open()?.id === p.id && form() === 'later') {
                  <form class="flex flex-col gap-3 rounded-lg bg-sunken p-4" (submit)="$event.preventDefault(); later(p)">
                    <b>{{ i.t('fin.com.laterTitle') }}</b>
                    <p class="m-0 text-[13px] text-ink-muted">{{ i.t('fin.com.dueStays') }}</p>
                    <div class="flex flex-wrap gap-3">
                      <label class="field w-44">{{ i.t('fin.date') }}<input class="input" type="date" [min]="day0" [value]="date()" (input)="date.set(val($event))" /></label>
                      <label class="field w-36">{{ i.t('collect.time') }}<input class="input" type="time" [value]="time()" (input)="time.set(val($event))" /></label>
                      <label class="field flex-[1_1_220px]">{{ i.t('fin.chq.why') }}<input class="input" maxlength="300" [value]="reason()" (input)="reason.set(val($event))" /></label>
                    </div>
                    <div class="flex gap-2">
                      <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('collect.set') }}</button>
                      <button type="button" class="btn btn-ghost" (click)="close()">{{ i.t('common.cancel') }}</button>
                    </div>
                  </form>
                } @else if (open()?.id === p.id) {
                  <form class="flex flex-col gap-3 rounded-lg bg-sunken p-4" (submit)="$event.preventDefault(); earn(p)">
                    <b>{{ i.t(form() === 'early' ? 'fin.com.early' : form() === 'share' ? 'fin.com.team.record' : form() === 'vat' ? 'fin.com.vat.record' : 'fin.com.earnTitle') }}</b>
                    @if (form() !== 'share') {
                      <p class="m-0 text-[13px] text-ink-muted">{{ i.t(form() === 'early' ? 'fin.com.earlyHint' : form() === 'vat' ? 'fin.com.vat.hint' : 'fin.com.earnHint', { amount: egp(form() === 'vat' ? p.vatMissing : p.amount) }) }}</p>
                    }
                    <div class="flex flex-wrap gap-3">
                      <label class="field w-48">{{ i.t(form() === 'early' ? 'fin.com.earlyDate' : 'fin.date') }}<input class="input" type="date" [value]="date()" (input)="date.set(val($event))" /></label>
                      @if (form() === 'early') {
                        <label class="field w-48">{{ i.t('fin.com.earlyLeft') }}<input class="input" dir="ltr" inputmode="decimal" [value]="left()" (input)="left.set(val($event))" /></label>
                      }
                    </div>
                    <div class="flex gap-2">
                      <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t(form() === 'earn' ? 'fin.com.earn' : 'common.save') }}</button>
                      <button type="button" class="btn btn-ghost" (click)="close()">{{ i.t('common.cancel') }}</button>
                    </div>
                  </form>
                }
              </li>
            }
          </ul>
        </section>
      }
      @if (d.team.length) {
        <section class="panel overflow-hidden">
          <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.com.team.onThis') }}</h3>
          @if (unset(d)) {
            <nv-notice tone="warn" class="mx-5 mb-3">{{ i.t('fin.com.team.missing') }} <a class="link" routerLink="/accounting/commissions/team">{{ i.t('fin.com.team.link') }}</a></nv-notice>
          }
          <ul class="m-0 list-none p-0">
            @for (m of d.team; track m.userId) {
              <li class="flex flex-col gap-3 border-t border-line px-5 py-3">
                <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
                  <span class="min-w-0 flex-[1_1_200px]"><span class="block font-medium"><bdi>{{ m.name }}</bdi></span><span class="block text-[13px] text-ink-muted">{{ i.t('roles.' + m.role) }}@if (m.from === 'DEAL' || m.from === 'PERSON') { · {{ i.t(m.from === 'DEAL' ? 'fin.com.team.dealOnly' : 'fin.com.team.own') }} }@if (m.usual !== null) { · {{ i.t('fin.com.team.usualIs', { p: pct(m.usual) + '%' }) }} }</span></span>
                  @if (m.percent === null) {
                    <span class="text-ink-muted">{{ i.t('fin.com.team.notSet') }}</span>
                  } @else {
                    <b class="tabular"><bdi dir="ltr">{{ pct(m.percent) }}%</bdi></b>
                  }
                  @if (canAsk && !d.cancelled) {
                    <button type="button" class="btn btn-sm btn-ghost" (click)="rate.set(m.userId)">{{ i.t('fin.com.team.changeHere') }}</button>
                  }
                </div>
                @if (rate() === m.userId) {
                  <nv-rate-form [target]="{ userId: m.userId, dealId: d.dealId }" [now]="m.percent" (done)="rated($event)" (cancel)="rate.set('')" />
                }
              </li>
            }
          </ul>
        </section>
      }
      @if (b.canWrite() && !d.cancelled) {
        @if (form() === 'parts' || !d.parts.length) {
          <form class="panel flex flex-col gap-4 p-5" (submit)="$event.preventDefault(); save(d)">
            <h3 class="m-0 text-base font-semibold">{{ i.t(d.parts.length ? 'fin.com.change' : 'fin.com.setIt') }}</h3>
            <p class="m-0 text-ink-muted">{{ i.t(d.parts.length ? 'fin.com.changeHint' : d.terms ? 'fin.com.notSetTerms' : 'fin.com.notSet') }}</p>
            <nv-commission-rows kind="amount" [(rows)]="rows" />
            <div class="flex flex-wrap gap-2">
              <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('common.save') }}</button>
              @if (d.parts.length) {
                @if (d.terms && !hasEarned(d)) {
                  <button type="button" class="btn btn-secondary" (click)="fill(d)">{{ i.t('fin.com.fromTerms') }}</button>
                }
                <button type="button" class="btn btn-ghost" (click)="close()">{{ i.t('common.cancel') }}</button>
              }
            </div>
          </form>
        } @else {
          <button type="button" class="btn btn-secondary self-start" (click)="change(d)">{{ i.t('fin.com.change') }}</button>
        }
      } @else if (!d.parts.length) {
        <nv-empty>{{ i.t('fin.com.notSet') }}</nv-empty>
      }
      <section class="panel overflow-hidden">
        <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.com.receipts') }}</h3>
        <ul class="m-0 list-none p-0">
          @for (r of d.receipts; track r.id) {
            <li class="flex flex-wrap items-start gap-x-6 gap-y-1 border-t border-line px-5 py-3">
              <span class="min-w-0 flex-[1_1_240px]">
                <span class="block">{{ b.day(r.date) }}</span>
                @if (r.cheque; as c) {
                  <a class="link text-[13px]" [routerLink]="['/accounting/cheques', c.id]">{{ i.t('fin.com.byCheque', { n: c.number }) }}</a>
                  @if (c.waiting) {
                    <span class="text-[13px] text-ink-muted"> · {{ i.t('fin.com.chequeWaiting') }}</span>
                  }
                } @else if (r.entry; as e) {
                  <a class="link text-[13px]" [routerLink]="['/accounting/entries', e.id]">{{ i.t('fin.entryN', { n: e.number }) }}</a>
                  @if (r.account; as a) {
                    <span class="text-[13px] text-ink-muted"> · <bdi>{{ b.name(a) }}</bdi></span>
                  }
                }
              </span>
              <span class="flex items-center gap-2">
                @if (r.undone) {
                  <span class="chip">{{ i.t('fin.com.undone') }}</span>
                }
                <span class="tabular font-semibold" [class.line-through]="r.undone"><bdi dir="ltr">{{ egp(r.amount) }}</bdi></span>
              </span>
            </li>
          } @empty {
            <li class="border-t border-line px-5 py-3 text-ink-muted">{{ i.t('fin.com.noReceipts') }}</li>
          }
        </ul>
        @if (b.canWrite() && hasEarned(d)) {
          <p class="m-0 border-t border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('fin.com.undoHint') }}</p>
        }
      </section>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class CommissionDealPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly egp = fmtEgp;
  protected readonly pct = fmtPercent;
  protected readonly canAsk = inject(Session).has('CEO', 'GM');
  /** Whose percentage on this deal is being changed. */
  protected readonly rate = signal('');
  protected readonly tone: Record<CommissionState, string> = { WAITING: '', READY: 'bg-clock-soft! text-clock-ink!', EARNED: 'bg-clock-soft! text-clock-ink!', RECEIVED: 'bg-positive-soft! text-positive!', CLOSED: '' };
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  protected readonly q = query(() => ['fin-com-deal', this.id()], (k) => api.finance.commissionDeal(String(k[1])));
  protected readonly deal = computed(() => (this.q.data()?.dealId === this.id() ? this.q.data()! : null));

  protected readonly form = signal<'' | 'parts' | 'earn' | 'early' | 'later' | 'share' | 'vat'>('');
  protected readonly open = signal<CommissionPart | null>(null);
  protected readonly rows = signal<PartRow[]>([]);
  protected readonly date = signal('');
  protected readonly left = signal('');
  protected readonly time = signal('');
  protected readonly reason = signal('');
  protected readonly day0 = today();
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  private filled = '';
  constructor() {
    effect(() => {
      const d = this.deal();
      // Once per deal, so a refresh in the background never overwrites what is being typed.
      if (!d || d.parts.length || this.filled === d.dealId) return;
      this.filled = d.dealId;
      untracked(() => this.fill(d));
    });
  }

  protected line = (p: CommissionPart) => partLine(this.b, p);
  protected when = (p: CommissionPart) => partWhen(this.b, p.clientPercent);
  protected paidShare = (d: DealCommission) => fmtPercent(d.price ? Math.floor((d.clientPaid * 10_000) / d.price) : 0);
  protected hasEarned = (d: DealCommission) => d.parts.some((p) => p.state === 'EARNED' || p.state === 'RECEIVED');

  protected unset = (d: DealCommission) => d.team.some((m) => m.percent === null);
  protected canShare = (p: CommissionPart) => (p.state === 'EARNED' || p.state === 'RECEIVED') && !p.opening && !p.share && !this.unset(this.deal()!) && this.deal()!.team.some((m) => m.percent);
  protected rated(status: string) {
    this.rate.set('');
    this.flash.show(this.i.t(status === 'PENDING' ? 'fin.com.team.asked' : 'fin.com.team.saved'));
  }
  protected fill(d: DealCommission) {
    this.rows.set(d.terms ? splitCommission(d.price, d.terms.rate, d.terms.parts).map(amountRow) : [partRow()]);
  }
  protected change(d: DealCommission) {
    this.close();
    const rest = d.parts.filter((p) => p.state === 'WAITING' || p.state === 'READY').map(amountRow);
    this.rows.set(rest.length ? rest : [partRow()]);
    this.form.set('parts');
  }
  protected start(p: CommissionPart, how: 'earn' | 'early' | 'later' | 'share' | 'vat') {
    this.error.set('');
    this.date.set(how === 'earn' || how === 'share' || how === 'vat' ? (p.earnedOn ?? today()) : '');
    this.left.set(fmtEgp(p.amount));
    this.time.set('10:00');
    this.reason.set('');
    this.open.set(p);
    this.form.set(how);
  }
  protected close() {
    this.error.set('');
    this.open.set(null);
    this.form.set('');
  }

  private async run(work: () => Promise<DealCommission>, done: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      this.q.set(await work());
      this.close();
      this.registry.invalidate(...COMMISSION_KEYS);
      this.flash.show(this.i.t(done));
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected save(d: DealCommission) {
    const parts = readParts(this.b, this.rows(), 'amount');
    if (typeof parts === 'string') return this.error.set(parts);
    void this.run(() => api.finance.setCommission(d.dealId, { parts: parts.map((p) => ({ clientPercent: p.clientPercent, amount: p.value, days: p.days })) }), 'fin.com.saved');
  }
  protected earn(p: CommissionPart) {
    const date = this.date();
    if (!date) return this.error.set(this.i.t('fin.com.need.date'));
    if (this.form() === 'earn') return void this.run(() => api.finance.earnCommission(p.id, { date }), 'fin.com.earned');
    if (this.form() === 'vat') return void this.run(() => api.finance.recordVat(p.id, date), 'fin.com.vat.recorded');
    if (this.form() === 'share') return void this.run(() => api.finance.recordShare(p.id, date), 'fin.com.team.recorded');
    const first = `${this.b.books()!.startMonth}-01`;
    if (date >= first) return this.error.set(this.i.t('fin.com.need.beforeStart', { day: this.b.day(first) }));
    const left = /^[0٠]+$/.test(this.left().trim()) ? 0 : parseEgp(this.left());
    if (left === null || left > p.amount) return this.error.set(this.i.t('fin.com.need.left', { max: fmtEgp(p.amount) }));
    void this.run(() => api.finance.earnCommission(p.id, { opening: true, date, left }), 'fin.com.saved');
  }
  protected later(p: CommissionPart) {
    const need = (k: string) => this.error.set(this.i.t(`fin.chq.need.${k}`));
    if (!this.date()) return need('when');
    const at = new Date(`${this.date()}T${this.time() || '10:00'}`);
    if (at.getTime() <= Date.now()) return need('past');
    if (this.reason().trim().length < 3) return need('reason');
    void this.run(() => api.finance.remindCommission(p.id, { at: at.toISOString(), reason: this.reason().trim() }), 'fin.chq.laterDone');
  }
  protected unearn(p: CommissionPart) {
    void this.run(() => api.finance.unearnCommission(p.id), 'fin.com.saved');
  }
}
