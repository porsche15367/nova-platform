import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtEgp, REGULAR_EVERY, takesCosts, type RegularEvery } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { AccountLines, accountRow, costOptions, readRows, rowsTotal, toRows, type AccountRow } from './account-lines';
import { Books } from './books';

/** The form for one regular payment. The id 'new' adds one. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AccountLines, Empty, Icon, Notice, Select],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/payments/regular" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">{{ i.t(isNew() ? 'fin.reg.add' : 'fin.reg.edit') }}</h2>
    </div>
    @if (q.error() && !q.data()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (!accounts.data() || (!isNew() && !q.data())) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else {
      <form class="panel flex flex-col gap-4 p-5" (submit)="$event.preventDefault(); save()">
        <div class="flex flex-wrap gap-3">
          <label class="field flex-[1_1_220px]">{{ i.t('fin.payee') }}<input class="input" maxlength="160" [value]="payee()" (input)="payee.set(val($event))" /></label>
          <label class="field flex-[2_1_280px]">{{ i.t('fin.payFor') }}<input class="input" maxlength="300" [value]="memo()" (input)="memo.set(val($event))" /></label>
        </div>
        <div class="flex flex-wrap gap-3">
          <label class="field w-52">{{ i.t('fin.reg.every') }}<nv-select [options]="everies" [value]="every()" (valueChange)="every.set($event)" /></label>
          <label class="field w-44">{{ i.t('fin.reg.next') }}<input class="input" type="date" [value]="next()" (input)="next.set(val($event))" /></label>
          <label class="field flex-[1_1_220px]">{{ i.t('fin.payFrom') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="money()" [value]="from()" (valueChange)="from.set($event)" /></label>
        </div>
        <nv-account-lines [options]="options()" [legend]="i.t('fin.reg.split')" [hint]="i.t('fin.reg.splitHint')" [(rows)]="rows" />
        <div class="rounded-lg bg-sunken px-4 py-3">{{ i.t('fin.total') }}: <b class="tabular"><bdi dir="ltr">{{ egp(total()) }}</bdi></b> {{ i.t('common.egp') }}</div>
        @if (error()) {
          <nv-notice tone="error">{{ error() }}</nv-notice>
        }
        <button type="submit" class="btn btn-primary self-start" [disabled]="busy()">{{ i.t('common.save') }}</button>
      </form>
    }
  `,
})
export class RegularPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly router = inject(Router);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly egp = fmtEgp;
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  protected readonly isNew = computed(() => this.id() === 'new');
  protected readonly accounts = query(() => ['fin-accounts'], () => api.finance.accounts());
  protected readonly q = query(() => (this.isNew() ? null : ['fin-regular', this.id()]), (k) => api.finance.regular(String(k[1])));
  protected readonly options = computed(() => costOptions(this.b, (this.accounts.data() ?? []).filter((a) => takesCosts(a.purpose))));
  protected readonly money = computed<SelectOption[]>(() => (this.accounts.data() ?? []).filter((a) => a.isLeaf && a.active && a.moneyKind === 'CASH').map((a) => ({ value: a.id, label: `${a.code} ${this.b.name(a)}` })));
  protected readonly everies: SelectOption[] = REGULAR_EVERY.map((n) => ({ value: String(n), label: this.i.t(`fin.reg.everyN.${n}`) }));

  protected readonly payee = signal('');
  protected readonly memo = signal('');
  protected readonly every = signal('1');
  protected readonly next = signal('');
  protected readonly from = signal('');
  protected readonly rows = signal<AccountRow[]>([accountRow()]);
  protected readonly total = computed(() => rowsTotal(this.rows()));
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  private loaded = '';
  constructor() {
    if (!this.b.canWrite()) void this.router.navigate(['/accounting/payments/regular']);
    effect(() => {
      const r = this.q.data();
      // Once, so a refresh in the background never overwrites what is being typed.
      if (!r || r.id !== this.id() || this.loaded === r.id) return;
      this.loaded = r.id;
      untracked(() => {
        this.payee.set(r.payee);
        this.memo.set(r.memo);
        this.every.set(String(r.every));
        this.next.set(r.nextDue);
        this.from.set(r.moneyAccountId);
        this.rows.set(toRows(this.b, r.lines));
      });
    });
  }

  protected async save() {
    const need = (key: string) => this.error.set(`${this.i.t(key)}: ${this.i.t('fin.required')}`);
    const payee = this.payee().trim();
    const memo = this.memo().trim();
    if (payee.length < 2) return need('fin.payee');
    if (memo.length < 2) return need('fin.payFor');
    if (!this.next()) return this.error.set(this.i.t('fin.reg.needDate'));
    if (!this.from()) return this.error.set(this.i.t('fin.noMoneyAccount'));
    const lines = readRows(this.b, this.rows(), this.options());
    if (typeof lines === 'string') return this.error.set(lines);
    const input = { payee, memo, moneyAccountId: this.from(), every: Number(this.every()) as RegularEvery, nextDue: this.next(), lines };
    this.busy.set(true);
    this.error.set('');
    try {
      if (this.isNew()) await api.finance.addRegular(input);
      else await api.finance.updateRegular(this.id(), input);
      this.registry.invalidate('fin-regulars', 'fin-regular', 'fin-history');
      this.flash.show(this.i.t('fin.reg.saved'));
      await this.router.navigate(['/accounting/payments/regular'], { replaceUrl: true });
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }
}
