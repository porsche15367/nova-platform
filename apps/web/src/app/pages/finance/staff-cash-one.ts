import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtEgp, parseEgp, takesCosts, type StaffCashDetail } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { AccountLines, accountRow, costOptions, readRows, rowsTotal, type AccountRow } from './account-lines';
import { Books, today } from './books';

/** Cash one person took: the receipts and cash they bring back, until nothing is left. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AccountLines, Empty, Icon, Notice, Select],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/staff-cash" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold"><bdi>{{ q.data()?.name ?? i.t('fin.tabs.staff-cash') }}</bdi></h2>
      @if (q.data(); as s) {
        @if (!s.left) {
          <span class="chip bg-positive-soft text-positive">{{ i.t('fin.staff.done') }}</span>
        } @else if (s.late) {
          <span class="chip bg-urgent-soft text-urgent">{{ i.t('fin.staff.lateChip') }}</span>
        }
      }
    </div>
    @if (q.error() && !q.data()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (!q.data()) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else if (q.data(); as s) {
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap items-start gap-x-10 gap-y-3 px-5 py-4">
          <div class="min-w-0 flex-[1_1_260px] text-lg"><bdi>{{ s.memo }}</bdi></div>
          <div>
            <div class="text-[13px] text-ink-muted">{{ i.t('fin.staff.left') }}</div>
            <div class="tabular text-[28px] leading-9 font-medium"><bdi dir="ltr">{{ egp(s.left) }}</bdi><span class="ms-2 text-base text-ink-muted">{{ i.t('common.egp') }}</span></div>
          </div>
        </div>
        <dl class="m-0 flex flex-wrap gap-x-10 gap-y-3 border-t border-line px-5 py-4">
          <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.staff.took') }}</dt><dd class="tabular m-0"><bdi dir="ltr">{{ egp(s.amount) }}</bdi></dd></div>
          <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.staff.given') }}</dt><dd class="m-0">{{ b.day(s.givenOn) }}</dd></div>
          <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.staff.settleBy') }}</dt><dd class="m-0" [class]="s.late ? 'font-medium text-urgent' : ''">{{ b.day(s.settleBy) }}</dd></div>
          @if (s.remind; as r) {
            <div class="self-end">{{ i.t('fin.chq.remindOn', { at: i.dt(r.at), reason: r.reason }) }}</div>
          }
          <a class="link self-end" [routerLink]="['/accounting/payments', s.paymentId]">{{ i.t('fin.staff.payment') }}</a>
        </dl>
        @if (s.left && b.canWrite() && !s.canSettle) {
          <p class="m-0 border-t border-line px-5 py-4 text-ink-muted">{{ i.t('fin.err.STAFF_CASH_OWN') }}</p>
        } @else if (s.left && s.canSettle) {
          @if (form() === 'settle') {
            <form class="flex flex-col gap-4 border-t border-line px-5 py-4" (submit)="$event.preventDefault(); settle(s)">
              <h3 class="m-0 text-base font-semibold">{{ i.t('fin.staff.settleTitle') }}</h3>
              <nv-account-lines [options]="options()" [legend]="i.t('fin.staff.receipts')" [hint]="i.t('fin.staff.receiptsHint')" [(rows)]="rows" />
              <div class="flex flex-wrap gap-3">
                <label class="field w-44">{{ i.t('fin.staff.back') }}<input class="input" dir="ltr" inputmode="decimal" [value]="back()" (input)="back.set(val($event))" /></label>
                <label class="field flex-[1_1_220px]">{{ i.t('fin.staff.into') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="cash()" [value]="into()" (valueChange)="into.set($event)" /></label>
                <label class="field w-44">{{ i.t('fin.staff.date') }}<input class="input" type="date" [min]="s.givenOn" [max]="day0" [value]="date()" (input)="date.set(val($event))" /></label>
              </div>
              @let rest = s.left - total();
              @if (rest < 0) {
                <nv-notice tone="warn">{{ i.t('fin.staff.over', { over: egp(-rest) }) }} <a class="link" routerLink="/accounting/payments/new" [queryParams]="{ amount: -rest, memo: s.memo, payee: s.name, owed: 1 }">{{ i.t('fin.staff.extra') }}</a></nv-notice>
              } @else {
                <div class="rounded-lg bg-sunken px-4 py-3">{{ i.t('fin.staff.after', { left: egp(rest) }) }}</div>
              }
              @if (error()) {
                <nv-notice tone="error">{{ error() }}</nv-notice>
              }
              <div class="flex gap-2">
                <button type="submit" class="btn btn-primary" [disabled]="busy() || rest < 0">{{ i.t('fin.staff.save') }}</button>
                <button type="button" class="btn btn-ghost" (click)="form.set('')">{{ i.t('common.cancel') }}</button>
              </div>
            </form>
          } @else if (form() === 'later') {
            <form class="flex flex-col gap-3 border-t border-line px-5 py-4" (submit)="$event.preventDefault(); later(s)">
              <h3 class="m-0 text-base font-semibold">{{ i.t('fin.chq.laterTitle') }}</h3>
              <div class="flex flex-wrap gap-3">
                <label class="field w-44">{{ i.t('fin.staff.date') }}<input class="input" type="date" [min]="day0" [value]="date()" (input)="date.set(val($event))" /></label>
                <label class="field w-36">{{ i.t('collect.time') }}<input class="input" type="time" [value]="time()" (input)="time.set(val($event))" /></label>
                <label class="field flex-[1_1_220px]">{{ i.t('fin.chq.why') }}<input class="input" maxlength="200" [value]="reason()" (input)="reason.set(val($event))" /></label>
              </div>
              @if (error()) {
                <nv-notice tone="error">{{ error() }}</nv-notice>
              }
              <div class="flex gap-2">
                <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('collect.set') }}</button>
                <button type="button" class="btn btn-ghost" (click)="form.set('')">{{ i.t('common.cancel') }}</button>
              </div>
            </form>
          } @else {
            <div class="flex flex-wrap gap-2 border-t border-line px-5 py-4">
              <button type="button" class="btn btn-primary" (click)="start('settle')">{{ i.t('fin.staff.settle') }}</button>
              @if (b.canWrite()) {
                <button type="button" class="btn btn-secondary" (click)="start('later')">{{ i.t('fin.staff.later') }}</button>
              }
            </div>
          }
        }
      </section>
      <section class="panel overflow-hidden">
        <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.staff.history') }}</h3>
        @if (s.settlements.length) {
          <ul class="m-0 list-none p-0">
            @for (x of s.settlements; track x.entry.id) {
              <li class="flex flex-wrap items-start gap-x-6 gap-y-1 border-t border-line px-5 py-3">
                <span class="min-w-0 flex-[1_1_240px]">
                  <span class="block" [class.line-through]="x.undone">
                    @if (x.spent) { <span class="me-4">{{ i.t('fin.staff.spent', { amount: egp(x.spent) }) }}</span> }
                    @if (x.returned) { <span>{{ i.t('fin.staff.returned', { amount: egp(x.returned) }) }}</span> }
                  </span>
                  <span class="block text-[13px] text-ink-muted">{{ b.day(x.date) }} · <bdi>{{ x.byName }}</bdi></span>
                </span>
                @if (x.undone) {
                  <span class="chip">{{ i.t('fin.staff.undone') }}</span>
                }
                <a class="link" [routerLink]="['/accounting/entries', x.entry.id]">{{ i.t('fin.entryN', { n: x.entry.number }) }}</a>
              </li>
            }
          </ul>
          @if (b.canWrite()) {
            <p class="m-0 border-t border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('fin.staff.undoHint') }}</p>
          }
        } @else {
          <p class="m-0 border-t border-line px-5 py-3 text-ink-muted">{{ i.t('fin.staff.noHistory') }}</p>
        }
      </section>
    }
  `,
})
export class StaffCashOnePage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly egp = fmtEgp;
  protected readonly day0 = today();
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  protected readonly q = query(() => ['fin-staff-one', this.id()], (k) => api.finance.staffCashOne(String(k[1])));
  private readonly accounts = query(() => ['fin-accounts'], () => api.finance.accounts());
  protected readonly options = computed(() => costOptions(this.b, (this.accounts.data() ?? []).filter((a) => takesCosts(a.purpose))));
  protected readonly cash = computed<SelectOption[]>(() => (this.accounts.data() ?? []).filter((a) => a.isLeaf && a.active && a.moneyKind === 'CASH').map((a) => ({ value: a.id, label: `${a.code} ${this.b.name(a)}` })));

  protected readonly form = signal<'' | 'settle' | 'later'>('');
  protected readonly rows = signal<AccountRow[]>([accountRow()]);
  protected readonly back = signal('');
  protected readonly into = signal('');
  protected readonly date = signal(today());
  protected readonly time = signal('10:00');
  protected readonly reason = signal('');
  protected readonly total = computed(() => rowsTotal(this.rows()) + (parseEgp(this.back()) ?? 0));
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  constructor() {
    effect(() => {
      this.id();
      untracked(() => this.form.set(''));
    });
  }

  protected start(form: 'settle' | 'later') {
    this.error.set('');
    this.rows.set([accountRow()]);
    this.back.set('');
    // Cash usually goes back to the cash box.
    this.into.set((this.accounts.data() ?? []).find((a) => a.code === '1101' && a.isLeaf && a.active)?.id ?? '');
    this.date.set(form === 'settle' ? today() : '');
    this.time.set('10:00');
    this.reason.set('');
    this.form.set(form);
  }

  protected settle(s: StaffCashDetail) {
    const back = this.back().trim() ? parseEgp(this.back()) : 0;
    if (back === null) return this.error.set(this.i.t('fin.staff.need.back'));
    const empty = this.rows().every((r) => !r.account.trim() && !r.amount.trim() && !r.memo.trim());
    if (empty && !back) return this.error.set(this.i.t('fin.staff.need.nothing'));
    const lines = empty ? [] : readRows(this.b, this.rows(), this.options());
    if (typeof lines === 'string') return this.error.set(lines);
    if (back && !this.into()) return this.error.set(this.i.t('fin.staff.need.into'));
    if (!this.date()) return this.error.set(this.i.t('fin.chq.need.when'));
    void this.run(() => api.finance.settleStaffCash(s.paymentId, { date: this.date(), lines, returned: back ? { amount: back, accountId: this.into() } : null }), 'fin.staff.saved');
  }

  protected later(s: StaffCashDetail) {
    const at = new Date(`${this.date()}T${this.time() || '10:00'}`);
    if (!this.date()) return this.error.set(this.i.t('fin.chq.need.when'));
    if (at.getTime() <= Date.now()) return this.error.set(this.i.t('fin.chq.need.past'));
    if (this.reason().trim().length < 3) return this.error.set(this.i.t('fin.chq.need.reason'));
    void this.run(() => api.finance.remindStaffCash(s.paymentId, { at: at.toISOString(), reason: this.reason().trim() }), 'fin.chq.laterDone');
  }

  private async run(work: () => Promise<StaffCashDetail>, done: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      this.q.set(await work());
      this.form.set('');
      this.registry.invalidate('fin-staff', 'fin-staff-summary', 'fin-entries', 'fin-summary');
      this.flash.show(this.i.t(done));
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }
}
