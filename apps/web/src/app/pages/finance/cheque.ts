import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { CHEQUE_DIRECTIONS, fmtEgp, parseEgp, type ChequeDetail, type ChequeDirection } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { Books, today } from './books';
import { CHEQUE_TONE } from './cheques';

/** One cheque: recording it, then whether it cleared, bounced, or needs another reminder. The id 'new' records one. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, Notice, Select],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/cheques" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">{{ cheque() ? i.t('fin.chq.title', { n: cheque()!.number }) : i.t('fin.chq.add') }}</h2>
      @if (cheque(); as c) {
        <span class="chip" [class]="tone[c.status]">{{ i.t('fin.chq.status.' + c.status) }}</span>
      }
    </div>
    @if (q.error() && !cheque()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (!accounts.data() || (!isNew() && !cheque())) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else if (isNew()) {
      <p class="m-0 text-ink-muted">{{ i.t('fin.chq.giveHint') }}</p>
      <form class="panel flex flex-col gap-4 p-5" (submit)="$event.preventDefault(); add()">
        <label class="flex min-h-11 cursor-pointer items-start gap-3">
          <input type="checkbox" class="mt-0.5 h-5 w-5 accent-action" [checked]="opening()" (change)="opening.set(!opening()); side('IN')" />
          <span><span class="font-medium">{{ i.t('fin.chq.isOpening') }}</span><span class="block text-[13px] text-ink-muted">{{ i.t('fin.chq.isOpeningHint') }}</span></span>
        </label>
        @if (opening()) {
          <div class="flex flex-wrap gap-2" role="group" [attr.aria-label]="i.t('fin.chq.which')">
            @for (d of directions; track d) {
              <button type="button" class="btn btn-sm" [class]="direction() === d ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="direction() === d" (click)="side(d)">{{ i.t('fin.chq.' + d) }}</button>
            }
          </div>
        }
        <div class="flex flex-wrap gap-3">
          <label class="field flex-[1_1_220px]">{{ i.t(direction() === 'IN' ? 'fin.chq.from' : 'fin.chq.to') }}<input class="input" maxlength="160" [value]="party()" (input)="party.set(val($event))" /></label>
          <label class="field w-44">{{ i.t('fin.amount') }}<input class="input" dir="ltr" inputmode="decimal" [value]="amount()" (input)="amount.set(val($event))" /></label>
        </div>
        <div class="flex flex-wrap gap-3">
          <label class="field w-44">{{ i.t('fin.chequeNo') }}<input class="input" dir="ltr" maxlength="40" [value]="number()" (input)="number.set(val($event))" /></label>
          @if (direction() === 'IN') {
            <label class="field flex-[1_1_180px]">{{ i.t('fin.chq.bank') }}<input class="input" maxlength="80" [value]="bank()" (input)="bank.set(val($event))" /></label>
          } @else {
            <label class="field flex-[1_1_180px]">{{ i.t('fin.drawnOn') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="cash()" [value]="account()" (valueChange)="account.set($event)" /></label>
          }
          <label class="field w-44">{{ i.t('fin.chq.due') }}<input class="input" type="date" [value]="due()" (input)="due.set(val($event))" /></label>
          @if (!opening()) {
            <label class="field w-44">{{ i.t('fin.chq.got') }}<input class="input" type="date" [max]="day0" [value]="date()" (input)="date.set(val($event))" /></label>
          }
        </div>
        <label class="field max-w-md">{{ i.t(direction() === 'IN' ? 'fin.chq.settles' : 'fin.chq.owed') }}
          <nv-select [options]="settled()" [value]="settles()" (valueChange)="settles.set($event)" />
          @if (direction() === 'IN') {
            <span class="text-[13px] font-normal text-ink-muted">{{ i.t('fin.chq.settlesHint') }}</span>
          }
        </label>
        @if (error()) {
          <nv-notice tone="error">{{ error() }}</nv-notice>
        }
        <button type="submit" class="btn btn-primary self-start" [disabled]="busy()">{{ i.t('fin.chq.save') }}</button>
      </form>
    } @else if (cheque(); as c) {
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap items-start gap-x-10 gap-y-3 px-5 py-4">
          <div class="min-w-0 flex-[1_1_260px]">
            <div class="text-[13px] text-ink-muted">{{ i.t(c.direction === 'IN' ? 'fin.chq.from' : 'fin.chq.to') }}</div>
            <div class="text-lg font-semibold"><bdi>{{ c.party }}</bdi></div>
          </div>
          <div class="tabular text-[28px] leading-9 font-medium"><bdi dir="ltr">{{ egp(c.amount) }}</bdi><span class="ms-2 text-base text-ink-muted">{{ i.t('common.egp') }}</span></div>
        </div>
        <dl class="m-0 flex flex-wrap gap-x-10 gap-y-3 border-t border-line px-5 py-4">
          <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.chq.due') }}</dt><dd class="m-0" [class]="c.due ? 'font-medium text-urgent' : ''">{{ b.day(c.dueDate) }}</dd></div>
          @if (c.direction === 'IN') {
            <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.chq.bank') }}</dt><dd class="m-0"><bdi>{{ c.bank }}</bdi></dd></div>
          }
          @if (c.bankAccount && (c.direction === 'OUT' || c.status === 'CLEARED')) {
            <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.drawnOn') }}</dt><dd class="m-0">{{ c.bankAccount.code }} {{ b.name(c.bankAccount) }}</dd></div>
          }
          @if (c.fromAccount; as f) {
            <div><dt class="text-[13px] text-ink-muted">{{ i.t(c.direction === 'IN' ? 'fin.chq.settles' : 'fin.chq.owed') }}</dt><dd class="m-0">{{ f.code }} {{ b.name(f) }}</dd></div>
          }
          @if (c.payment; as p) {
            <a class="link self-end" [routerLink]="['/accounting/payments', p.id]">{{ i.t('fin.paymentN', { n: p.number }) }}</a>
          }
          @if (c.opening) {
            <div class="self-end text-ink-muted">{{ i.t('fin.chq.opening') }}</div>
          }
          @if (c.remind; as r) {
            <div class="self-end">{{ i.t('fin.chq.remindOn', { at: i.dt(r.at), reason: r.reason }) }}</div>
          }
        </dl>
        @if (error()) {
          <nv-notice tone="error" class="mx-5 mb-4">{{ error() }}</nv-notice>
        }
        @if (b.canWrite() && form()) {
          <form class="flex flex-col gap-3 border-t border-line px-5 py-4" (submit)="$event.preventDefault(); go(c)">
            <h3 class="m-0 text-base font-semibold">{{ i.t('fin.chq.' + form() + 'Title') }}</h3>
            @if (form() === 'bounce') {
              <p class="m-0 text-ink-muted">{{ i.t(c.direction === 'IN' && c.status === 'WAITING' ? 'fin.chq.bounceBodyIN' : 'fin.chq.bounceBody') }}</p>
            }
            <div class="flex flex-wrap gap-3">
              <label class="field w-44">{{ i.t(form() === 'clear' ? 'fin.chq.clearedOn' : 'fin.chq.bouncedOn') }}<input class="input" type="date" [min]="form() === 'later' ? day0 : c.since" [max]="form() === 'later' ? null : day0" [value]="date()" (input)="date.set(val($event))" /></label>
              @if (form() === 'later') {
                <label class="field w-36">{{ i.t('collect.time') }}<input class="input" type="time" [value]="time()" (input)="time.set(val($event))" /></label>
              }
              @if (form() === 'clear') {
                @if (c.direction === 'IN') {
                  <label class="field flex-[1_1_220px]">{{ i.t('fin.chq.into') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="cash()" [value]="account()" (valueChange)="account.set($event)" /></label>
                }
              } @else {
                <label class="field flex-[1_1_220px]">{{ i.t('fin.chq.why') }}<input class="input" maxlength="200" [value]="reason()" (input)="reason.set(val($event))" /></label>
              }
            </div>
            <div class="flex gap-2">
              <button type="submit" class="btn" [class]="form() === 'bounce' ? 'btn-danger' : 'btn-primary'" [disabled]="busy()">{{ i.t(form() === 'later' ? 'collect.set' : 'fin.chq.' + form()) }}</button>
              <button type="button" class="btn btn-ghost" (click)="form.set('')">{{ i.t('common.cancel') }}</button>
            </div>
          </form>
        } @else if (b.canWrite()) {
          <div class="flex flex-wrap gap-2 border-t border-line px-5 py-4 empty:hidden">
            @if (c.status === 'WAITING') {
              <button type="button" class="btn btn-primary" (click)="start('clear')">{{ i.t('fin.chq.clear') }}</button>
            }
            @if (c.status === 'WAITING' || c.status === 'PASSED') {
              <button type="button" class="btn btn-move" (click)="start('bounce')">{{ i.t('fin.chq.bounce') }}</button>
            }
            @if (c.status === 'WAITING') {
              <button type="button" class="btn btn-secondary" (click)="start('later')">{{ i.t('fin.chq.later') }}</button>
            }
            @if (c.canUndo) {
              <button type="button" class="btn btn-ghost ms-auto" [disabled]="busy()" (click)="undo(c)">{{ i.t('fin.chq.undo') }}</button>
            }
          </div>
        }
      </section>
      @if (c.steps.length) {
        <section class="panel overflow-hidden">
          <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.chq.history') }}</h3>
          <ul class="m-0 list-none p-0">
            @for (s of c.steps; track s.entryId) {
              <li class="flex flex-wrap items-start gap-x-6 gap-y-1 border-t border-line px-5 py-3">
                <span class="min-w-0 flex-[1_1_240px]"><b class="font-semibold">{{ i.t('fin.chq.step.' + s.step) }}</b> · {{ b.day(s.date) }} · <bdi>{{ s.byName }}</bdi>
                  @if (s.step === 'BOUNCE' || s.step === 'UNDO') {
                    <span class="block text-[13px] text-ink-muted"><bdi>{{ s.memo }}</bdi></span>
                  }
                </span>
                <a class="link" [routerLink]="['/accounting/entries', s.entryId]">{{ i.t('fin.entryN', { n: s.number }) }}</a>
              </li>
            }
          </ul>
        </section>
      }
    }
  `,
})
export class ChequePage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly router = inject(Router);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly egp = fmtEgp;
  protected readonly tone = CHEQUE_TONE;
  protected readonly directions = CHEQUE_DIRECTIONS;
  protected readonly day0 = today();
  protected readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  protected readonly isNew = computed(() => this.id() === 'new');
  protected readonly accounts = query(() => ['fin-accounts'], () => api.finance.accounts());
  protected readonly q = query(() => (this.isNew() ? null : ['fin-cheque', this.id()]), (k) => api.finance.cheque(String(k[1])));
  protected readonly cheque = computed(() => (!this.isNew() && this.q.data()?.id === this.id() ? this.q.data()! : null));

  private readonly open = computed(() => (this.accounts.data() ?? []).filter((a) => a.isLeaf && a.active));
  private readonly option = (a: { id: string; code: string; nameEn: string; nameAr: string }): SelectOption => ({ value: a.id, label: `${a.code} ${this.b.name(a)}` });
  protected readonly cash = computed(() => this.open().filter((a) => a.moneyKind === 'CASH').map(this.option));
  protected readonly settled = computed(() => this.open().filter((a) => !a.moneyKind).map(this.option));

  protected readonly direction = signal<ChequeDirection>('IN');
  protected readonly opening = signal(false);
  protected readonly party = signal('');
  protected readonly amount = signal('');
  protected readonly number = signal('');
  protected readonly bank = signal('');
  protected readonly due = signal('');
  protected readonly settles = signal('');
  protected readonly account = signal('');
  protected readonly form = signal<'' | 'clear' | 'bounce' | 'later'>('');
  protected readonly date = signal(today());
  protected readonly time = signal('10:00');
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  constructor() {
    effect(() => {
      const isNew = this.isNew();
      const loaded = !!this.accounts.data();
      untracked(() => {
        this.form.set('');
        this.error.set('');
        if (isNew && !this.b.canWrite()) void this.router.navigate(['/accounting/cheques']);
        if (isNew && loaded && !this.settles()) this.side('IN');
      });
    });
  }

  /** The usual account for each side: owed by developers, or owed to suppliers. */
  protected side(d: ChequeDirection) {
    this.direction.set(d);
    this.settles.set(this.open().find((a) => a.code === (d === 'IN' ? '1201' : '2101') && !a.moneyKind)?.id ?? '');
  }

  protected start(form: 'clear' | 'bounce' | 'later') {
    this.error.set('');
    this.date.set(form === 'later' ? '' : today());
    this.time.set('10:00');
    this.reason.set('');
    // One bank account is the usual case, so it is already chosen.
    const banks = this.open().filter((a) => a.moneyKind === 'CASH' && a.code !== '1101');
    this.account.set(banks.length === 1 ? banks[0].id : '');
    this.form.set(form);
  }

  private stop(key: string) {
    this.error.set(this.i.t(`fin.chq.need.${key}`));
  }
  private async run(work: () => Promise<unknown>, done: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await work();
      this.form.set('');
      this.registry.invalidate('fin-cheques', 'fin-cheque-summary');
      this.flash.show(this.i.t(`fin.chq.${done}`));
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected add() {
    const direction = this.direction();
    const amount = parseEgp(this.amount());
    if (this.party().trim().length < 2) return this.stop('party');
    if (!amount) return this.stop('amount');
    if (!this.number().trim()) return this.stop('number');
    if (direction === 'IN' && !this.bank().trim()) return this.stop('bank');
    if (direction === 'OUT' && !this.account()) return this.stop('account');
    if (!this.due() || (!this.opening() && !this.date())) return this.stop('due');
    if (!this.settles()) return this.stop('settles');
    void this.run(async () => {
      const { id } = await api.finance.addCheque({
        direction,
        opening: this.opening(),
        number: this.number().trim(),
        bank: this.bank().trim(),
        party: this.party().trim(),
        amount,
        dueDate: this.due(),
        date: this.opening() ? null : this.date(),
        fromAccountId: this.settles(),
        bankAccountId: direction === 'OUT' ? this.account() : null,
      });
      await this.router.navigate(['/accounting/cheques', id], { replaceUrl: true });
    }, 'saved');
  }

  protected go(c: ChequeDetail) {
    const form = this.form();
    const reason = this.reason().trim();
    if (!this.date()) return this.stop('when');
    if (form === 'clear') {
      if (c.direction === 'IN' && !this.account()) return this.stop('account');
      return void this.run(async () => this.q.set(await api.finance.clearCheque(c.id, { date: this.date(), bankAccountId: c.direction === 'IN' ? this.account() : null })), 'done');
    }
    if (reason.length < 3) return this.stop('reason');
    if (form === 'bounce') return void this.run(async () => this.q.set(await api.finance.bounceCheque(c.id, { date: this.date(), reason })), 'done');
    const at = new Date(`${this.date()}T${this.time() || '10:00'}`);
    if (at.getTime() <= Date.now()) return this.stop('past');
    void this.run(async () => this.q.set(await api.finance.remindCheque(c.id, { at: at.toISOString(), reason })), 'laterDone');
  }

  protected async undo(c: ChequeDetail) {
    const reason = await this.confirm.askReason({ title: this.i.t('fin.chq.undoTitle'), confirm: this.i.t('fin.chq.undo'), reasonLabel: this.i.t('fin.chq.undoWhy') });
    if (reason) await this.run(async () => this.q.set(await api.finance.undoCheque(c.id, reason)), 'undone');
  }
}
