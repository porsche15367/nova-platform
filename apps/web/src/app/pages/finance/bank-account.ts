import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtEgp, parseEgp, type BankDetail, type BankLineItem } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { readBankFile, readBankText, type BankFile } from '../../core/bank-file';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { Books, today } from './books';

const total = (xs: Array<{ amount: number }>) => xs.reduce((n, x) => n + x.amount, 0);

/** One account and month: enter the closing balance, add the statement, and settle what is on one side only. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, Notice, Select],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/bank" [queryParams]="{ month: month() }" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 min-w-0 flex-1 text-xl font-semibold">{{ check() ? check()!.account.code + ' ' + b.name(check()!.account) : '' }}</h2>
      <nv-select class="w-48 max-sm:w-full" [ariaLabel]="i.t('fin.month')" [options]="b.months()" [value]="month()" (valueChange)="go($event)" />
    </div>
    @if (q.error() && !check()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (!check()) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else {
      @let c = check()!;
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap items-end gap-x-10 gap-y-4 px-5 py-4">
          <div><div class="text-[13px] text-ink-muted">{{ i.t('fin.bank.books') }}</div><div class="tabular text-2xl font-medium"><bdi dir="ltr">{{ egp(c.books) }}</bdi></div></div>
          @if (edits()) {
            <form class="flex flex-wrap items-end gap-2" (submit)="$event.preventDefault(); saveClosing()">
              <label class="field w-56">{{ i.t(c.cashBox ? 'fin.bank.countHint' : 'fin.bank.closingHint') }}<input class="input" dir="ltr" inputmode="decimal" [value]="closing()" (input)="closing.set(val($event))" /></label>
              <button type="submit" class="btn btn-secondary" [disabled]="busy()">{{ i.t('common.save') }}</button>
            </form>
          } @else {
            <div><div class="text-[13px] text-ink-muted">{{ i.t(c.cashBox ? 'fin.bank.counted' : 'fin.bank.closing') }}</div><div class="tabular text-2xl font-medium"><bdi dir="ltr">{{ c.closing === null ? '—' : egp(c.closing) }}</bdi></div></div>
          }
        </div>
        <div class="flex flex-col gap-3 border-t border-line px-5 py-4">
          @if (c.gap === null) {
            <p class="m-0 text-ink-muted">{{ i.t(c.cashBox ? 'fin.bank.countHint' : 'fin.bank.enter') }}</p>
          } @else if (c.gap) {
            <nv-notice [tone]="c.cashBox ? 'error' : 'warn'">{{ i.t(c.cashBox ? 'fin.bank.boxGap' : 'fin.bank.gap', { amount: egp(abs(c.gap)) }) }}</nv-notice>
          } @else {
            <p class="m-0 font-medium text-positive">{{ i.t(c.cashBox ? 'fin.bank.boxOk' : c.booksOnly.count || c.bankOnly.count ? 'fin.bank.okDiff' : 'fin.bank.okAll') }}</p>
          }
          @if (error()) {
            <nv-notice tone="error">{{ error() }}</nv-notice>
          }
          <div class="flex flex-wrap items-center gap-2 empty:hidden">
            @if (c.done; as d) {
              <span class="text-ink-muted">{{ i.t('fin.bank.finished', { name: d.byName, at: i.dt(d.at) }) }}</span>
              @if (b.canWrite()) {
                <button type="button" class="btn btn-ghost" [disabled]="busy()" (click)="reopen()">{{ i.t('fin.bank.reopen') }}</button>
              }
            } @else if (b.canWrite()) {
              @if (ended() && c.gap !== null && (c.cashBox || !c.gap)) {
                <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="finish()">{{ i.t('fin.bank.finish') }}</button>
              }
              <label class="ms-auto flex min-h-11 cursor-pointer items-center gap-2 text-[13px]"><input type="checkbox" class="h-5 w-5 accent-action" [checked]="c.cashBox" [disabled]="busy()" (change)="setBox(!c.cashBox)" />{{ i.t('fin.bank.isBox') }}</label>
            }
          </div>
        </div>
      </section>

      @if (!c.cashBox) {
        @if (edits()) {
          <details class="panel" [open]="!c.matches.length && !c.bankOnly.count">
            <summary class="cursor-pointer px-5 py-4 font-semibold">{{ i.t('fin.bank.add') }}</summary>
            <div class="flex flex-col gap-3 border-t border-line px-5 py-4">
              <p class="m-0 text-[13px] text-ink-muted">{{ i.t('fin.bank.addHint') }}</p>
              <label class="btn btn-secondary cursor-pointer self-start focus-within:outline-2 focus-within:outline-action"><nv-icon name="upload" />{{ i.t('fin.bank.file') }}<input type="file" accept=".csv,.xlsx,text/csv" class="sr-only" (change)="pickFile($event)" /></label>
              <label class="field">{{ i.t('fin.bank.paste') }}<textarea class="input min-h-24" dir="auto" [value]="pasted()" (input)="paste(val($event))"></textarea></label>
              @if (noHead()) {
                <nv-notice tone="error">{{ i.t('fin.bank.noHead') }}</nv-notice>
              }
              @if (file(); as f) {
                <div class="overflow-x-auto rounded-lg border border-line">
                  <table class="table-std">
                    <tbody>
                      @for (r of f.rows.slice(0, 5); track $index) {
                        <tr><td class="whitespace-nowrap">{{ b.day(r.date) }}</td><td><bdi>{{ b.text(r.description) }}</bdi></td><td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ egp(r.amount) }}</bdi></td></tr>
                      }
                    </tbody>
                  </table>
                </div>
                <p class="m-0">{{ i.t('fin.bank.found', { n: f.rows.length, inn: egp(sums().inn), out: egp(sums().out) }) }}@if (f.unread) { <span class="text-urgent">· {{ i.t('fin.bank.unread', { n: f.unread }) }}</span> }</p>
                <button type="button" class="btn btn-primary self-start" [disabled]="busy() || !f.rows.length" (click)="add(f.rows)">{{ i.t('fin.bank.addN', { n: f.rows.length }) }}</button>
              }
              <form class="flex flex-wrap items-end gap-3 border-t border-line pt-3" (submit)="$event.preventDefault(); addOne()">
                <span class="w-full text-[13px] font-medium">{{ i.t('fin.bank.oneLine') }}</span>
                <label class="field w-44">{{ i.t('fin.date') }}<input class="input" type="date" [max]="day0" [value]="date()" (input)="date.set(val($event))" /></label>
                <label class="field flex-[1_1_200px]">{{ i.t('fin.memo') }}<input class="input" maxlength="300" [value]="text()" (input)="text.set(val($event))" /></label>
                <label class="field w-36">{{ i.t('fin.bank.way') }}<nv-select [options]="ways" [value]="way()" (valueChange)="way.set($event)" /></label>
                <label class="field w-36">{{ i.t('fin.amount') }}<input class="input" dir="ltr" inputmode="decimal" [value]="amount()" (input)="amount.set(val($event))" /></label>
                <button type="submit" class="btn btn-secondary" [disabled]="busy()">{{ i.t('fin.bank.addOne') }}</button>
              </form>
            </div>
          </details>
        }
        @if (edits() && c.bankOnly.count && c.booksOnly.count) {
          <div class="flex flex-wrap items-center gap-3">
            <p class="m-0 min-w-0 flex-1 text-[13px] text-ink-muted">{{ i.t('fin.bank.matchHint') }}</p>
            <button type="button" class="btn btn-ghost" [disabled]="busy()" (click)="rematch()">{{ i.t('fin.bank.rematch') }}</button>
          </div>
        }
        <div class="grid grid-cols-2 items-start gap-4 max-lg:grid-cols-1">
          @for (side of sides; track side) {
            @let lines = side === 'bank' ? c.bankOnlyLines : c.booksOnlyLines;
            <section class="panel min-w-0 overflow-hidden">
              <h3 class="m-0 flex flex-wrap items-baseline justify-between gap-2 px-5 py-3 text-base font-semibold">{{ i.t(side === 'bank' ? 'fin.bank.bankOnly' : 'fin.bank.booksOnly') }}
                @if (lines.length) {
                  <span class="tabular text-[13px] font-normal text-ink-muted"><bdi dir="ltr">{{ egp(side === 'bank' ? c.bankOnly.total : c.booksOnly.total) }}</bdi></span>
                }
              </h3>
              <ul class="m-0 max-h-[560px] list-none overflow-y-auto p-0">
                @for (l of lines; track l.id) {
                  <li class="flex items-start gap-3 border-t border-line px-5 py-3">
                    @if (edits() && !l.settledOn) {
                      <input type="checkbox" class="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-action" [attr.aria-label]="l.description + ' ' + egp(l.amount)" [checked]="picked().has(l.id)" (change)="toggle(l.id)" />
                    }
                    <span class="min-w-0 flex-1">
                      <span class="block break-words"><bdi>{{ b.text(l.description) || '—' }}</bdi></span>
                      <span class="block text-[13px] text-ink-muted">{{ b.day(l.date) }}@if (l.entry; as e) { · <a class="link" [routerLink]="['/accounting/entries', e.id]">{{ i.t('fin.entryN', { n: e.number }) }}</a> }@if (l.settledOn) { · {{ i.t('fin.bank.later', { day: b.day(l.settledOn) }) }} }</span>
                      @if (edits() && side === 'bank' && !l.settledOn) {
                        <span class="mt-1 flex gap-4 text-[13px]">
                          <a class="link py-1" [routerLink]="l.amount < 0 ? '/accounting/payments/new' : '/accounting/entries/new'" [queryParams]="record(l)">{{ i.t(l.amount < 0 ? 'fin.bank.pay' : 'fin.bank.record') }}</a>
                          <button type="button" class="link py-1 text-urgent!" [disabled]="busy()" (click)="remove(l)">{{ i.t('fin.bank.remove') }}</button>
                        </span>
                      }
                    </span>
                    <bdi class="tabular font-semibold whitespace-nowrap" dir="ltr">{{ egp(l.amount) }}</bdi>
                  </li>
                } @empty {
                  <li class="border-t border-line px-5 py-3 text-ink-muted">{{ i.t('fin.bank.none') }}</li>
                }
              </ul>
            </section>
          }
        </div>
        @if (picked().size) {
          <div class="panel sticky bottom-4 z-10 flex flex-wrap items-center gap-3 px-5 py-3 shadow-lg">
            <span class="tabular min-w-0 flex-1">{{ i.t('fin.bank.sums', { bank: egp(chosen().bank), books: egp(chosen().books) }) }}</span>
            @if (!chosen().bankIds.length) {
              <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="seen()">{{ i.t('fin.bank.seen') }}</button>
            }
            <button type="button" class="btn btn-primary" [disabled]="busy() || chosen().bank !== chosen().books" (click)="match()">{{ i.t('fin.bank.match') }}</button>
            <button type="button" class="btn btn-ghost" (click)="picked.set(none)">{{ i.t('common.cancel') }}</button>
          </div>
        }
        @if (c.matches.length) {
          <details class="panel">
            <summary class="cursor-pointer px-5 py-4 font-semibold">{{ i.t('fin.bank.matches', { n: c.matches.length }) }}</summary>
            <ul class="m-0 max-h-[560px] list-none overflow-y-auto p-0">
              @for (m of c.matches; track m.id) {
                <li class="flex flex-wrap items-start gap-x-6 gap-y-1 border-t border-line px-5 py-3">
                  <span class="min-w-0 flex-[1_1_200px]">
                    @for (l of m.bank; track l.id) {
                      <span class="block"><bdi>{{ b.text(l.description) || '—' }}</bdi> <span class="text-[13px] text-ink-muted">{{ b.day(l.date) }}</span></span>
                    } @empty {
                      <span class="text-ink-muted">{{ i.t('fin.bank.cancelOut') }}</span>
                    }
                  </span>
                  <span class="min-w-0 flex-[1_1_200px]">
                    @for (l of m.books; track l.id) {
                      <span class="block"><bdi>{{ b.text(l.description) }}</bdi>@if (l.entry; as e) { <a class="link text-[13px]" [routerLink]="['/accounting/entries', e.id]">{{ i.t('fin.entryN', { n: e.number }) }}</a> }</span>
                    }
                  </span>
                  <bdi class="tabular font-semibold" dir="ltr">{{ egp(sum(m.books)) }}</bdi>
                  @if (edits()) {
                    <button type="button" class="link text-[13px]" [disabled]="busy()" (click)="unmatch(m.id)">{{ i.t('fin.bank.unmatch') }}</button>
                  }
                </li>
              }
            </ul>
          </details>
        }
      }
    }
  `,
})
export class BankAccountPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly egp = fmtEgp;
  protected readonly sum = total;
  protected readonly abs = Math.abs;
  protected readonly sides = ['bank', 'books'] as const;
  protected readonly day0 = today();
  protected val = (e: Event) => (e.target as HTMLInputElement | HTMLTextAreaElement).value;

  private readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly month = computed(() => this.params().get('month') ?? this.b.lastMonth());
  protected readonly q = query(() => ['fin-bank-account', this.id(), this.month()], (k) => api.finance.bankCheck(String(k[1]), String(k[2])));
  protected readonly check = computed<BankDetail | null>(() => {
    const c = this.q.data();
    return c && c.account.id === this.id() && c.month === this.month() ? c : null;
  });
  protected readonly edits = computed(() => this.b.canWrite() && !this.check()?.done);
  protected readonly ended = computed(() => this.month() < today().slice(0, 7));

  protected readonly closing = signal('');
  protected readonly none: ReadonlySet<string> = new Set();
  protected readonly picked = signal<ReadonlySet<string>>(this.none);
  protected readonly pasted = signal('');
  protected readonly file = signal<BankFile | null>(null);
  protected readonly noHead = signal(false);
  protected readonly date = signal('');
  protected readonly text = signal('');
  protected readonly way = signal('out');
  protected readonly amount = signal('');
  protected readonly ways = [
    { value: 'out', label: this.i.t('fin.bank.out') },
    { value: 'in', label: this.i.t('fin.bank.inn') },
  ];
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly sums = computed(() => {
    const rows = this.file()?.rows ?? [];
    return { inn: total(rows.filter((r) => r.amount > 0)), out: -total(rows.filter((r) => r.amount < 0)) };
  });
  protected readonly chosen = computed(() => {
    const c = this.check();
    const of = (xs: BankLineItem[] = []) => xs.filter((x) => this.picked().has(x.id));
    const [bank, books] = [of(c?.bankOnlyLines), of(c?.booksOnlyLines)];
    return { bank: total(bank), books: total(books), bankIds: bank.map((x) => x.id), lineIds: books.map((x) => x.id) };
  });

  private filled = '';
  constructor() {
    // The balance is filled in once per month, so a refresh doesn't wipe what is being typed.
    effect(() => {
      const c = this.check();
      const at = `${this.id()} ${this.month()}`;
      if (!c || this.filled === at) return;
      this.filled = at;
      untracked(() => {
        this.closing.set(c.closing === null ? '' : fmtEgp(c.closing));
        this.picked.set(this.none);
        this.error.set('');
        this.clearFile();
      });
    });
  }

  protected go = (month: string) => void this.router.navigate([], { queryParams: { month } });
  protected toggle(id: string) {
    this.picked.update((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }
  /** Fills the payment or the entry with what the bank says. */
  protected record(l: BankLineItem) {
    const amount = Math.abs(l.amount);
    return l.amount < 0 ? { from: this.id(), amount, memo: l.description } : { account: this.id(), amount, memo: l.description, date: l.date };
  }

  private clearFile() {
    this.file.set(null);
    this.noHead.set(false);
    this.pasted.set('');
  }
  protected paste(text: string) {
    this.pasted.set(text);
    const f = text.trim() ? readBankText(text) : null;
    this.file.set(f);
    this.noHead.set(!!text.trim() && !f);
  }
  protected async pickFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const picked = input.files?.[0];
    if (!picked) return;
    this.pasted.set('');
    const f = await readBankFile(picked).catch(() => null);
    input.value = '';
    this.file.set(f);
    this.noHead.set(!f);
  }

  private async run(work: () => Promise<unknown>, done?: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await work();
      this.picked.set(this.none);
      if (done) this.flash.show(done);
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      await this.q.reload();
      this.registry.invalidate('fin-bank', 'fin-summary');
      this.busy.set(false);
    }
  }

  protected saveClosing() {
    const raw = this.closing().trim();
    // An overdrawn account has a balance below zero.
    const n = parseEgp(raw.replace(/^[-−]/, ''));
    if (n === null) return this.error.set(this.i.t('fin.bank.enter'));
    void this.run(() => api.finance.bankClosing(this.id(), this.month(), /^[-−]/.test(raw) ? -n : n), this.i.t('fin.saved'));
  }
  protected add(rows: BankFile['rows']) {
    void this.run(async () => {
      const r = await api.finance.addBankLines(this.id(), rows);
      this.clearFile();
      this.flash.show(this.i.t('fin.bank.added', { ...r }));
    });
  }
  protected addOne() {
    const n = parseEgp(this.amount());
    if (!n || !this.date() || !this.text().trim()) return this.error.set(this.i.t('fin.bank.needLine'));
    this.add([{ date: this.date(), description: this.text().trim(), amount: this.way() === 'in' ? n : -n }]);
    this.text.set('');
    this.amount.set('');
  }
  protected match() {
    const { bankIds, lineIds } = this.chosen();
    void this.run(() => api.finance.matchBank(this.id(), { bankIds, lineIds }), this.i.t('fin.bank.matched'));
  }
  protected seen() {
    void this.run(() => api.finance.seenAtBank(this.id(), this.chosen().lineIds), this.i.t('fin.bank.matched'));
  }
  protected rematch() {
    void this.run(async () => this.flash.show(this.i.t('fin.bank.rematched', { n: (await api.finance.rematchBank(this.id())).matched })));
  }
  protected unmatch(id: string) {
    void this.run(() => api.finance.unmatchBank(id));
  }
  protected setBox(cashBox: boolean) {
    void this.run(() => api.finance.setCashBox(this.id(), cashBox), this.i.t('fin.saved'));
  }
  protected async remove(l: BankLineItem) {
    if (await this.confirm.ask({ title: this.i.t('fin.bank.removeTitle'), body: l.description, confirm: this.i.t('fin.bank.remove'), danger: true })) await this.run(() => api.finance.removeBankLine(l.id));
  }
  protected async finish() {
    if (await this.confirm.ask({ title: this.i.t('fin.bank.finishTitle', { month: this.b.month(this.month()) }), body: this.i.t('fin.bank.finishBody'), confirm: this.i.t('fin.bank.finish') }))
      await this.run(() => api.finance.finishBank(this.id(), this.month()));
  }
  protected reopen() {
    void this.run(() => api.finance.reopenBank(this.id(), this.month()));
  }
}
