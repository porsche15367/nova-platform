import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtEgp, naturalBalance, parseEgp, type EntryDetail, type EntryInput } from '@nova/shared';
import { api, query } from '../../core/api';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Empty, Notice } from '../../ui/ui';
import { Session } from '../../core/session';
import { AccountInput } from './account-input';
import { Books, today } from './books';

interface Row {
  key: number;
  /** "5401 Rent", as typed or picked from the list. */
  account: string;
  debit: string;
  credit: string;
  memo: string;
}
let nextKey = 0;
const blank = (): Row => ({ key: nextKey++, account: '', debit: '', credit: '', memo: '' });

/** One entry: a form while it is a draft, a fixed record once posted. The id 'new' or 'opening' starts one. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AccountInput, Empty, Icon, Notice],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/entries" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">{{ heading() }}</h2>
      @if (posted(); as e) {
        <span class="chip">{{ i.t(e.reversedBy ? 'fin.reversed' : e.source === 'REVERSAL' ? 'fin.reversal' : e.source === 'OPENING' ? 'fin.opening' : 'fin.posted') }}</span>
      }
    </div>
    @if (q.error() && !entry()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (!ready()) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else if (posted() ?? (b.canWrite() ? null : entry()); as e) {
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap gap-x-10 gap-y-3 border-b border-line px-5 py-4">
          <div><div class="text-[13px] text-ink-muted">{{ i.t('fin.date') }}</div>{{ b.day(e.date) }}</div>
          <div class="min-w-0 flex-1"><div class="text-[13px] text-ink-muted">{{ i.t('fin.memo') }}</div><bdi>{{ b.text(e.memo) }}</bdi></div>
        </div>
        <div class="overflow-x-auto">
          <table class="table-std">
            <thead><tr><th>{{ i.t('fin.account') }}</th><th class="text-end!">{{ i.t('fin.debit') }}</th><th class="text-end!">{{ i.t('fin.credit') }}</th></tr></thead>
            <tbody>
              @for (l of e.lines; track l.id) {
                <tr>
                  <td>
                    <a class="link" [routerLink]="['/accounting/tree', l.accountId]">{{ l.accountCode }} {{ i.locale === 'ar' ? l.accountNameAr : l.accountNameEn }}</a>
                    @if (l.memo) {
                      <span class="block text-xs text-ink-muted"><bdi>{{ b.text(l.memo) }}</bdi></span>
                    }
                  </td>
                  <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ l.amount > 0 ? egp(l.amount) : '' }}</bdi></td>
                  <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ l.amount < 0 ? egp(-l.amount) : '' }}</bdi></td>
                </tr>
              }
              <tr class="font-semibold"><td>{{ i.t('fin.total') }}</td><td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ egp(e.total) }}</bdi></td><td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ egp(creditOf(e)) }}</bdi></td></tr>
            </tbody>
          </table>
        </div>
        <div class="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line px-5 py-3 text-[13px] text-ink-muted">
          <span>{{ i.t('fin.madeBy', { name: e.createdByName, at: i.dt(e.createdAt) }) }}</span>
          @if (e.postedByName) {
            <span>{{ i.t('fin.postedBy', { name: e.postedByName, at: i.dt(e.postedAt) }) }}</span>
          }
          @if (e.payment; as p) {
            <a class="link" [routerLink]="['/accounting/payments', p.id]">{{ i.t('fin.paymentN', { n: p.number }) }}</a>
          }
          @if (e.reverses; as r) {
            <a class="link" [routerLink]="['/accounting/entries', r.id]">{{ i.t('fin.reversesN', { n: r.number }) }}</a>
          }
          @if (e.reversedBy; as r) {
            <a class="link" [routerLink]="['/accounting/entries', r.id]">{{ i.t('fin.reversedByN', { n: r.number }) }}</a>
          }
          @if (e.invoiceId) {
            <a class="link" [routerLink]="['/accounting/suppliers/invoices', e.invoiceId]">{{ i.t('fin.sup.openInvoice') }}</a>
          }
          @if (e.commissionDealId) {
            <a class="link" [routerLink]="['/accounting/commissions/deals', e.commissionDealId]">{{ i.t('fin.com.openCom') }}</a>
          }
          @if (e.payrollMonth) {
            <a class="link" [routerLink]="['/payroll', e.payrollMonth]">{{ i.t('nav.payroll') }}</a>
          }
          @if (e.settlesId) {
            <a class="link" [routerLink]="['/accounting/staff-cash', e.settlesId]">{{ i.t('fin.staff.open1') }}</a>
          }
          @if (e.chequeId) {
            <a class="link" [routerLink]="['/accounting/cheques', e.chequeId]">{{ i.t('fin.openCheque') }}</a>
          }
          @if (b.canWrite() && e.status === 'POSTED' && !e.reversedBy && e.source !== 'REVERSAL' && !e.chequeId && !reversing()) {
            <button type="button" class="btn btn-move ms-auto" (click)="startReverse(e)">{{ i.t('fin.reverse') }}</button>
          }
        </div>
        @if (reversing()) {
          <form class="flex flex-col gap-3 border-t border-line px-5 py-4" (submit)="$event.preventDefault(); reverse(e)">
            <h3 class="m-0 text-base font-semibold">{{ i.t('fin.reverseTitle', { n: e.number! }) }}</h3>
            <p class="m-0 text-ink-muted">{{ i.t(asksCeo() ? 'fin.reverseAsk' : 'fin.reverseBody') }}</p>
            <div class="flex flex-wrap gap-3">
              @if (e.source !== 'OPENING' && !asksCeo()) {
                <label class="field w-44">{{ i.t('fin.reverseDate') }}<input class="input" type="date" [min]="e.date" [value]="date()" (input)="date.set(val($event))" /></label>
              }
              <label class="field flex-[1_1_260px]">{{ i.t('fin.reverseReason') }}<input class="input" maxlength="300" [value]="reason()" (input)="reason.set(val($event))" /></label>
            </div>
            @if (error()) {
              <nv-notice tone="error">{{ error() }}</nv-notice>
            }
            <div class="flex gap-2">
              <button type="submit" class="btn btn-danger" [disabled]="busy() || reason().trim().length < 3 || !date()">{{ i.t(asksCeo() ? 'fin.sendToCeo' : 'fin.reverse') }}</button>
              <button type="button" class="btn btn-ghost" (click)="reversing.set(false)">{{ i.t('common.cancel') }}</button>
            </div>
          </form>
        }
      </section>
    } @else {
      @if (!opening()) {
        <section class="panel flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3">
          <p class="m-0 flex-[1_1_100%] text-ink-muted">{{ i.t('fin.explain.rare') }}</p>
          @for (l of everyday; track l.key) {
            <a class="link py-1" [routerLink]="l.link">{{ i.t('fin.explain.' + l.key) }}</a>
          }
        </section>
      }
      <form class="panel flex flex-col gap-4 p-5" (submit)="$event.preventDefault()">
        <div class="flex flex-wrap gap-3">
          <label class="field w-44">{{ i.t('fin.date') }}<input class="input" type="date" [disabled]="opening()" [value]="date()" (input)="date.set(val($event))" /></label>
          <label class="field flex-[1_1_260px]">{{ i.t('fin.memo') }}<input class="input" maxlength="300" [value]="memo()" (input)="memo.set(val($event))" /></label>
        </div>
        <div class="flex flex-col gap-1 rounded-lg bg-sunken px-4 py-3">
          <p class="m-0"><b>{{ i.t('fin.debit') }}</b>: {{ i.t('fin.explain.debit') }}</p>
          <p class="m-0"><b>{{ i.t('fin.credit') }}</b>: {{ i.t('fin.explain.credit') }}</p>
          <p class="m-0 text-[13px] text-ink-muted">{{ i.t('fin.explain.example') }}</p>
        </div>
        <datalist id="fin-accounts">
          @for (o of options(); track o.id) {
            <option [value]="o.label"></option>
          }
        </datalist>
        <div class="flex flex-col gap-2">
          <div class="line-grid text-[13px] font-medium text-ink-muted max-md:hidden!" aria-hidden="true">
            <span>{{ i.t('fin.account') }}</span><span>{{ i.t('fin.debit') }}</span><span>{{ i.t('fin.credit') }}</span><span>{{ i.t('fin.lineMemo') }}</span><span></span>
          </div>
          @for (r of rows(); track r.key; let n = $index) {
            <div class="line-grid max-md:rounded-lg max-md:border max-md:border-line max-md:p-3">
              <nv-account-input class="max-md:col-span-full" list="fin-accounts" [options]="options()" [label]="i.t('fin.account') + ' ' + (n + 1)" [value]="r.account" (typed)="set(r.key, { account: $event })" (left)="tidy(r.key)" />
              <input class="input text-end" dir="ltr" inputmode="decimal" [placeholder]="i.t('fin.debit')" [attr.aria-label]="i.t('fin.debit') + ' ' + (n + 1)" [value]="r.debit" (input)="set(r.key, { debit: val($event), credit: '' })" (blur)="tidy(r.key)" />
              <input class="input text-end" dir="ltr" inputmode="decimal" [placeholder]="i.t('fin.credit')" [attr.aria-label]="i.t('fin.credit') + ' ' + (n + 1)" [value]="r.credit" (input)="set(r.key, { credit: val($event), debit: '' })" (blur)="tidy(r.key)" />
              <input class="input max-md:col-span-1" maxlength="300" [placeholder]="i.t('fin.lineMemo')" [attr.aria-label]="i.t('fin.lineMemo') + ' ' + (n + 1)" [value]="r.memo" (input)="set(r.key, { memo: val($event) })" />
              <button type="button" class="grid h-10 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink-muted hover:bg-sunken max-md:justify-self-end" [attr.aria-label]="i.t('fin.removeLine', { n: n + 1 })" (click)="drop(r.key)"><nv-icon name="x" /></button>
              @if (moves(r); as e) {
                <span class="col-span-full text-[13px] text-ink-muted" aria-live="polite">{{ i.t(e.up ? 'fin.explain.up' : 'fin.explain.down', { name: e.name, amount: egp(e.amount) }) }}</span>
              }
            </div>
          }
          <button type="button" class="link self-start py-2" (click)="add()">+ {{ i.t('fin.addLine') }}</button>
        </div>
        <div class="flex flex-wrap items-center gap-x-8 gap-y-2 rounded-lg bg-sunken px-4 py-3" aria-live="polite">
          <span>{{ i.t('fin.debit') }}: <b class="tabular" dir="ltr">{{ egp(sums().debit) }}</b></span>
          <span>{{ i.t('fin.credit') }}: <b class="tabular" dir="ltr">{{ egp(sums().credit) }}</b></span>
          @if (sums().debit === sums().credit) {
            @if (sums().debit) {
              <span class="font-semibold text-positive">{{ i.t('fin.balanced') }}</span>
            }
          } @else {
            <span class="font-semibold text-urgent">{{ i.t('fin.difference') }}: <span class="tabular" dir="ltr">{{ egp(gap()) }}</span> {{ i.t(sums().debit > sums().credit ? 'fin.signDebit' : 'fin.signCredit') }}</span>
          }
        </div>
        @if (error()) {
          <nv-notice tone="error">{{ error() }}</nv-notice>
        }
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="post()">{{ i.t('fin.post') }}</button>
          <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="saveDraft()">{{ i.t('fin.saveDraft') }}</button>
          @if (entry()) {
            <button type="button" class="btn btn-move ms-auto" [disabled]="busy()" (click)="remove()">{{ i.t('fin.deleteDraft') }}</button>
          }
        </div>
      </form>
    }
  `,
  styles: `
    .line-grid { display: grid; gap: 0.5rem; align-items: center; grid-template-columns: minmax(240px, 2fr) 130px 130px minmax(120px, 1fr) 44px; }
    @media (width < 48rem) { .line-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
  `,
})
export class EntryPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly router = inject(Router);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  protected readonly egp = fmtEgp;
  private readonly route = inject(ActivatedRoute);
  protected readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  private readonly isNew = computed(() => this.id() === 'new' || this.id() === 'opening');

  private readonly accounts = query(() => ['fin-accounts'], () => api.finance.accounts());
  protected readonly q = query(() => (this.isNew() ? null : ['fin-entry', this.id()]), (k) => api.finance.entry(String(k[1])));
  protected readonly entry = computed(() => (!this.isNew() && this.q.data()?.id === this.id() ? this.q.data()! : null));
  protected readonly posted = computed(() => (this.entry()?.status === 'POSTED' ? this.entry() : null));
  protected readonly opening = computed(() => this.id() === 'opening' || this.entry()?.source === 'OPENING');
  protected readonly ready = computed(() => !!this.accounts.data() && (this.isNew() || !!this.entry()));
  protected readonly heading = computed(() => {
    const e = this.entry();
    if (e?.number) return this.i.t('fin.entryN', { n: e.number });
    if (this.opening()) return this.i.t('fin.opening');
    return this.i.t(e ? 'fin.editEntry' : 'fin.newEntry');
  });

  protected readonly date = signal(today());
  protected readonly memo = signal('');
  protected readonly rows = signal<Row[]>([blank(), blank()]);
  protected readonly reversing = signal(false);
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly options = computed(() =>
    (this.accounts.data() ?? []).filter((a) => a.isLeaf && a.active && (this.opening() || !a.moneyKind || a.moneyKind === 'CASH')).map((a) => ({ id: a.id, code: a.code, type: a.type, name: this.b.name(a), label: `${a.code} ${this.b.name(a)}` })),
  );
  /** What a line does to its account, in words: the same side raises some accounts and lowers others. */
  protected moves(r: Row) {
    const acc = this.options().find((o) => o.label === r.account.trim() || o.code === r.account.trim());
    const amount = parseEgp(r.debit || r.credit);
    return acc && amount ? { name: acc.name, amount, up: naturalBalance(acc.type, r.debit ? amount : -amount) > 0 } : null;
  }
  /** What most entries are for has its own page, which fills in both sides. */
  protected readonly everyday = [
    { key: 'pay', link: '/accounting/payments/new' },
    { key: 'invoice', link: '/accounting/suppliers/invoices/new' },
    ...(inject(Session).modules().has('brokerage') ? [{ key: 'commission', link: '/accounting/commissions' }] : []),
  ];
  protected readonly sums = computed(() => {
    const add = (k: 'debit' | 'credit') => this.rows().reduce((n, r) => n + (parseEgp(r[k]) ?? 0), 0);
    return { debit: add('debit'), credit: add('credit') };
  });
  protected readonly gap = computed(() => Math.abs(this.sums().debit - this.sums().credit));

  /** Undoing this entry would take money back out, which the CEO approves first. */
  protected readonly asksCeo = computed(() => {
    const e = this.posted();
    if (!e || e.source === 'OPENING') return false;
    const kind = new Map((this.accounts.data() ?? []).map((a) => [a.id, a.moneyKind]));
    return e.lines.some((l) => l.amount > 0 && kind.get(l.accountId)) && !e.lines.every((l) => kind.get(l.accountId) === 'CASH');
  });

  private filled = '';
  constructor() {
    // Fill the form once per entry, so a refresh in the background doesn't wipe what is being typed.
    effect(() => {
      const id = this.id();
      const e = this.entry();
      const books = this.b.books();
      if (this.filled === id || !books || !this.accounts.data() || (!this.isNew() && !e)) return;
      this.filled = id;
      untracked(() => this.fill(e, id === 'opening' ? books.openingDate : today()));
    });
  }

  private fill(e: EntryDetail | null, date: string) {
    this.error.set('');
    this.reversing.set(false);
    this.date.set(e?.date ?? date);
    this.memo.set(e?.memo ?? (this.opening() ? this.i.t('fin.openingMemo') : ''));
    const text = (n: number) => (n > 0 ? fmtEgp(n) : '');
    this.rows.set(
      e?.lines.length
        ? e.lines.map((l) => ({ key: nextKey++, account: `${l.accountCode} ${this.i.locale === 'ar' ? l.accountNameAr : l.accountNameEn}`, debit: text(l.amount), credit: text(-l.amount), memo: l.memo ?? '' }))
        : [blank(), blank()],
    );
    // Money the bank received that the books don't have yet.
    const from = this.route.snapshot.queryParamMap;
    const acc = this.options().find((o) => o.id === from.get('account'));
    if (!e && acc && from.get('amount')) {
      this.date.set(from.get('date') ?? date);
      this.memo.set(from.get('memo') ?? '');
      this.rows.set([{ ...blank(), account: acc.label, debit: text(Number(from.get('amount'))) }, { ...blank(), credit: text(Number(from.get('amount'))) }]);
    }
  }

  protected val = (e: Event) => (e.target as HTMLInputElement).value;
  protected creditOf = (e: EntryDetail) => e.lines.reduce((n, l) => (l.amount < 0 ? n - l.amount : n), 0);
  protected set(key: number, patch: Partial<Row>) {
    this.rows.update((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  /** Show the line the way it will be saved: 1250.5 → 1,250.50, and a typed code with its name. */
  protected tidy(key: number) {
    const r = this.rows().find((x) => x.key === key);
    if (!r) return;
    const show = (t: string) => (parseEgp(t) ? fmtEgp(parseEgp(t)!) : t);
    const acc = this.options().find((o) => o.code === r.account.trim());
    this.set(key, { account: acc?.label ?? r.account, debit: show(r.debit), credit: show(r.credit) });
  }
  protected add() {
    this.rows.update((rs) => [...rs, blank()]);
  }
  protected drop(key: number) {
    this.rows.update((rs) => rs.filter((r) => r.key !== key));
  }

  /** The form as the server takes it, or null with the reason on screen. Empty lines are dropped. */
  private read(): EntryInput | null {
    const lines: EntryInput['lines'] = [];
    for (const [n, r] of this.rows().entries()) {
      if (!r.account.trim() && !r.debit.trim() && !r.credit.trim() && !r.memo.trim()) continue;
      const typed = r.account.trim();
      const acc = this.options().find((o) => o.label === typed || o.code === typed);
      if (!acc) return this.stop(this.i.t('fin.lineAccount', { n: n + 1 }));
      const amount = parseEgp(r.debit || r.credit);
      if (!amount) return this.stop(this.i.t('fin.lineAmount', { n: n + 1 }));
      lines.push({ accountId: acc.id, amount: r.debit ? amount : -amount, memo: r.memo.trim() || null });
    }
    if (!lines.length) return this.stop(this.i.t('fin.noLines'));
    const memo = this.memo().trim();
    if (memo.length < 2 || !this.date()) return this.stop(`${this.i.t(memo.length < 2 ? 'fin.memo' : 'fin.date')}: ${this.i.t('fin.required')}`);
    return { date: this.date(), memo, opening: this.opening() || undefined, lines };
  }
  private stop(text: string): null {
    this.error.set(text);
    return null;
  }

  private async run(work: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await work();
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** Save the form; a new entry moves to its own address, so a second click updates it instead of adding another. */
  private async save(input: EntryInput): Promise<string> {
    const e = this.entry();
    if (e) {
      await api.finance.updateEntry(e.id, input);
      return e.id;
    }
    const { id } = await api.finance.createEntry(input);
    this.filled = id;
    await this.router.navigate(['/accounting/entries', id], { replaceUrl: true });
    void this.b.q.reload();
    return id;
  }

  protected saveDraft() {
    const input = this.read();
    if (!input) return;
    void this.run(async () => {
      await this.save(input);
      this.flash.show(this.i.t('fin.draftSaved'));
    });
  }

  protected async post() {
    const input = this.read();
    if (!input) return;
    if (input.lines.length < 2) return void this.stop(this.i.t('fin.err.LINES'));
    if (this.gap()) return void this.stop(this.i.t('fin.err.BALANCE'));
    if (!(await this.confirm.ask({ title: this.i.t('fin.postTitle'), body: this.i.t('fin.postBody'), confirm: this.i.t('fin.post') }))) return;
    await this.run(async () => {
      const id = await this.save(input);
      const { number } = await api.finance.postEntry(id);
      await Promise.all([this.q.reload(), this.b.q.reload()]);
      this.flash.show(this.i.t('fin.postedN', { n: number }));
    });
  }

  protected async remove() {
    const e = this.entry();
    if (!e) return;
    if (!(await this.confirm.ask({ title: this.i.t('confirm.deleteTitle', { name: this.i.t('fin.draftName') }), body: this.i.t('confirm.deleteBody'), confirm: this.i.t('common.delete'), danger: true }))) return;
    await this.run(async () => {
      await api.finance.deleteEntry(e.id);
      void this.b.q.reload();
      this.flash.show(this.i.t('fin.deleted'));
      await this.router.navigate(['/accounting/entries']);
    });
  }

  protected startReverse(e: EntryDetail) {
    this.date.set(today() > e.date ? today() : e.date);
    this.reason.set('');
    this.error.set('');
    this.reversing.set(true);
  }
  protected reverse(e: EntryDetail) {
    void this.run(async () => {
      if (this.asksCeo()) {
        const p = await api.finance.askReversal(e.id, this.reason().trim());
        this.flash.show(this.i.t('fin.sent', { n: p.number }));
        await this.router.navigate(['/accounting/payments', p.id]);
        return;
      }
      const r = await api.finance.reverseEntry(e.id, { date: this.date(), reason: this.reason().trim() });
      this.reversing.set(false);
      await Promise.all([this.q.reload(), this.b.q.reload()]);
      this.flash.show(this.i.t('fin.reversedAs', { n: r.number }));
    });
  }
}
