import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtEgp, parseEgp, supplierKey, takesCosts, westernDigits, type FinanceError, type InvoiceDetail, type InvoiceInput } from '@nova/shared';
import { api, ApiError, debounced, query, QueryRegistry } from '../../core/api';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Empty, Notice } from '../../ui/ui';
import { AccountLines, accountRow, costOptions, readRows, rowsTotal, type AccountRow } from './account-lines';
import { Books, today } from './books';
import { PAY_TONE } from './decide';
import { invoiceState } from './invoice-list';

type Other = { id: string; number: number; supplierNumber: string; date: string; amount: number };

/** One supplier invoice: entering it, then what paid it. The id 'new' enters one. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AccountLines, Empty, Icon, Notice],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/suppliers" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">@if (invoice(); as v) {<bdi>{{ i.t('fin.sup.title', { n: v.supplierNumber }) }}</bdi>} @else {{{ i.t('fin.sup.add') }}}</h2>
      @if (invoice(); as v) {
        @let s = state(v);
        <span class="chip" [class]="s.tone">{{ i.t('fin.sup.state.' + s.key) }}</span>
      }
    </div>
    @if (q.error() && !invoice()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (!accounts.data() || (!isNew() && !invoice())) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else if (isNew()) {
      <form class="panel flex flex-col gap-4 p-5" (submit)="$event.preventDefault(); add()">
        <div class="flex flex-wrap items-start gap-3">
          <label class="field flex-[2_1_260px]">{{ i.t('fin.sup.supplier') }}
            <input class="input" list="fin-suppliers" autocomplete="off" maxlength="160" [value]="supplier()" (input)="supplier.set(val($event)); reset()" />
            <span class="text-[13px] font-normal text-ink-muted">{{ i.t('fin.sup.supplierHint') }}</span>
          </label>
          <datalist id="fin-suppliers">
            @for (s of found.data()?.items; track s.id) {
              <option [value]="s.name"></option>
            }
          </datalist>
          <label class="field flex-[1_1_200px]">{{ i.t('fin.sup.theirNumber') }}
            <input class="input" dir="ltr" maxlength="60" autocomplete="off" [value]="number()" (input)="number.set(val($event)); reset()" />
            <span class="text-[13px] font-normal text-ink-muted">{{ i.t('fin.sup.numberHint') }}</span>
          </label>
        </div>
        @if (unknown()) {
          <div class="flex flex-col gap-3 rounded-lg bg-sunken p-4">
            <p class="m-0"><bdi>{{ i.t('fin.sup.isNew', { name: supplier().trim() }) }}</bdi></p>
            <div class="flex flex-wrap gap-3">
              <label class="field flex-[1_1_180px]">{{ i.t('fin.sup.taxNumber') }}<input class="input" dir="ltr" inputmode="numeric" maxlength="20" [value]="tax()" (input)="tax.set(val($event))" /></label>
              <label class="field flex-[1_1_180px]">{{ i.t('fin.sup.phone') }}<input class="input" dir="ltr" type="tel" maxlength="40" [value]="phone()" (input)="phone.set(val($event))" /></label>
            </div>
          </div>
        }
        <div class="flex flex-wrap gap-3">
          <label class="field w-44">{{ i.t('fin.sup.date') }}<input class="input" type="date" [max]="day0" [value]="date()" (input)="date.set(val($event)); reset()" /></label>
          <label class="field w-44">{{ i.t('fin.sup.dueDate') }}<input class="input" type="date" [value]="due()" (input)="due.set(val($event))" /></label>
          <label class="field flex-[2_1_260px]">{{ i.t('fin.sup.memo') }}<input class="input" maxlength="200" [value]="memo()" (input)="memo.set(val($event))" /></label>
        </div>
        <label class="field max-w-xl">{{ i.t('fin.sup.taxId') }}
          <input class="input" dir="ltr" maxlength="80" autocomplete="off" [value]="taxId()" (input)="taxId.set(val($event)); reset()" />
          <span class="text-[13px] font-normal text-ink-muted">{{ i.t('fin.sup.taxIdHint') }}</span>
        </label>
        <label class="flex min-h-11 cursor-pointer items-start gap-3">
          <input type="checkbox" class="mt-0.5 h-5 w-5 accent-action" [checked]="opening()" (change)="opening.set(!opening())" />
          <span><span class="font-medium">{{ i.t('fin.sup.isOpening') }}</span><span class="block text-[13px] text-ink-muted">{{ i.t('fin.sup.isOpeningHint') }}</span></span>
        </label>
        @if (opening()) {
          <label class="field w-44">{{ i.t('fin.sup.stillOwed') }}<input class="input" dir="ltr" inputmode="decimal" [value]="amount()" (input)="amount.set(val($event))" /></label>
        } @else {
          <nv-account-lines [options]="options()" [legend]="i.t('fin.sup.split')" [hint]="i.t('fin.sup.splitHint')" [(rows)]="rows" />
          <div class="rounded-lg bg-sunken px-4 py-3">{{ i.t('fin.total') }}: <b class="tabular"><bdi dir="ltr">{{ egp(total()) }}</bdi></b> {{ i.t('common.egp') }}</div>
        }
        @if (error()) {
          <nv-notice tone="error">{{ error() }}
            @if (other(); as o) {
              <a class="link mt-1 block" target="_blank" [routerLink]="['/accounting/suppliers/invoices', o.id]">{{ i.t('fin.sup.seeOther') }}: <bdi>{{ i.t('fin.sup.other', { n: o.supplierNumber, day: b.day(o.date), amount: egp(o.amount) }) }}</bdi></a>
            }
          </nv-notice>
        }
        <button type="submit" class="btn btn-primary self-start" [disabled]="busy()">{{ i.t(similar() ? 'fin.sup.saveSure' : 'fin.sup.save') }}</button>
      </form>
    } @else if (invoice(); as v) {
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap items-start gap-x-10 gap-y-3 px-5 py-4">
          <div class="min-w-0 flex-[1_1_260px]">
            <a class="link text-lg" [routerLink]="['/accounting/suppliers', v.supplier.id]"><bdi>{{ v.supplier.name }}</bdi></a>
            <div class="text-ink-muted"><bdi>{{ v.memo }}</bdi></div>
          </div>
          <div>
            <div class="tabular text-[28px] leading-9 font-medium"><bdi dir="ltr">{{ egp(v.amount) }}</bdi><span class="ms-2 text-base text-ink-muted">{{ i.t('common.egp') }}</span></div>
            @if (v.status === 'OPEN' && v.left && v.left < v.amount) {
              <div class="text-ink-muted">{{ i.t('fin.sup.left') }}: <bdi dir="ltr">{{ egp(v.left) }}</bdi></div>
            }
          </div>
        </div>
        <dl class="m-0 flex flex-wrap gap-x-10 gap-y-3 border-t border-line px-5 py-4">
          <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.sup.date') }}</dt><dd class="m-0">{{ b.day(v.date) }}</dd></div>
          <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.sup.dueDate') }}</dt><dd class="m-0" [class]="v.overdue ? 'font-medium text-urgent' : ''">{{ b.day(v.dueDate) }}</dd></div>
          <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.sup.ourNumber') }}</dt><dd class="m-0">{{ v.number }}</dd></div>
          <div class="min-w-0"><dt class="text-[13px] text-ink-muted">{{ i.t('fin.sup.taxId') }}</dt><dd class="m-0 break-all">@if (v.taxId) {<bdi dir="ltr">{{ v.taxId }}</bdi>} @else {{{ i.t('fin.sup.noTaxId') }}}</dd></div>
          @if (b.canWrite() && v.status === 'OPEN' && !changing()) {
            <button type="button" class="link self-end" (click)="startChange(v)">{{ i.t('fin.sup.change') }}</button>
          }
        </dl>
        @if (changing()) {
          <form class="flex flex-wrap items-end gap-3 border-t border-line px-5 py-4" (submit)="$event.preventDefault(); change(v)">
            <label class="field w-44">{{ i.t('fin.sup.dueDate') }}<input class="input" type="date" [value]="due()" (input)="due.set(val($event))" /></label>
            <label class="field flex-[1_1_260px]">{{ i.t('fin.sup.taxId') }}<input class="input" dir="ltr" maxlength="80" [value]="taxId()" (input)="taxId.set(val($event))" /></label>
            <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('common.save') }}</button>
            <button type="button" class="btn btn-ghost" (click)="changing.set(false)">{{ i.t('common.cancel') }}</button>
          </form>
        }
        @if (v.lines.length) {
          <table class="table-std border-t border-line">
            <thead><tr><th>{{ i.t('fin.account') }}</th><th class="text-end!">{{ i.t('fin.amount') }}</th></tr></thead>
            <tbody>
              @for (l of v.lines; track $index) {
                <tr>
                  <td>{{ l.accountCode }} {{ i.locale === 'ar' ? l.accountNameAr : l.accountNameEn }}@if (l.memo) {<span class="block text-xs text-ink-muted"><bdi>{{ l.memo }}</bdi></span>}</td>
                  <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ egp(l.amount) }}</bdi></td>
                </tr>
              }
            </tbody>
          </table>
        }
        <div class="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line px-5 py-3 text-[13px] text-ink-muted">
          <span>{{ i.t('fin.madeBy', { name: v.createdByName, at: i.dt(v.createdAt) }) }}</span>
          @if (v.opening) {
            <span>{{ i.t('fin.chq.opening') }}</span>
          }
          @if (v.entry; as e) {
            <a class="link" [routerLink]="['/accounting/entries', e.id]">{{ i.t('fin.entryN', { n: e.number }) }}</a>
            @if (e.date !== v.date) {
              <span>{{ i.t('fin.sup.bookedOn', { day: b.day(e.date) }) }}</span>
            }
          }
          @if (v.voidedBy; as e) {
            <a class="link" [routerLink]="['/accounting/entries', e.id]">{{ i.t('fin.reversedByN', { n: e.number }) }}</a>
          }
        </div>
        @if (error()) {
          <nv-notice tone="error" class="mx-5 mb-4">{{ error() }}</nv-notice>
        }
        @if (b.canWrite() && v.status === 'OPEN') {
          <div class="flex flex-wrap items-center gap-2 border-t border-line px-5 py-4">
            @if (v.left) {
              <a class="btn btn-primary" routerLink="/accounting/payments/new" [queryParams]="{ supplier: v.supplier.id, invoice: v.id }">{{ i.t('fin.sup.pay') }}</a>
            }
            @if (v.payments.length) {
              <span class="text-[13px] text-ink-muted">{{ i.t('fin.sup.voidHint') }}</span>
            } @else {
              <button type="button" class="btn btn-move ms-auto" [disabled]="busy()" (click)="voidIt(v)">{{ i.t('fin.sup.void') }}</button>
            }
          </div>
        }
      </section>
      @if (b.canWrite() && v.ahead.length) {
        <section class="panel flex flex-col gap-3 p-5">
          <div><h3 class="m-0 text-base font-semibold">{{ i.t('fin.sup.ahead') }}</h3><p class="m-0 text-ink-muted">{{ i.t('fin.sup.aheadBody') }}</p></div>
          @for (p of v.ahead; track p.paymentId) {
            <div class="flex flex-wrap items-center gap-3">
              <a class="link" [routerLink]="['/accounting/payments', p.paymentId]">{{ i.t('fin.sup.aheadLine', { n: p.number, day: b.day(p.paidOn), left: egp(p.left) }) }}</a>
              <button type="button" class="btn btn-secondary btn-sm" [disabled]="busy()" (click)="use(v, p.paymentId, least(p.left, v.left))">{{ i.t('fin.sup.use', { amount: egp(least(p.left, v.left)) }) }}</button>
            </div>
          }
        </section>
      }
      @if (v.status === 'OPEN') {
        <section class="panel overflow-hidden">
          <h3 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('fin.sup.payments') }}</h3>
          @if (v.payments.length) {
            <ul class="m-0 list-none p-0">
              @for (p of v.payments; track p.id) {
                <li class="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-line px-5 py-3">
                  <a class="link flex-[1_1_180px]" [routerLink]="['/accounting/payments', p.id]">{{ i.t('fin.paymentN', { n: p.number }) }}@if (p.paidOn) {, {{ b.day(p.paidOn) }}}</a>
                  <span class="chip" [class]="tone[p.status]">{{ i.t('fin.payStatus.' + p.status) }}</span>
                  <b class="tabular"><bdi dir="ltr">{{ egp(p.amount) }}</bdi></b>
                  @if (b.canWrite() && p.status === 'PAID') {
                    <button type="button" class="btn btn-ghost btn-sm" [disabled]="busy()" (click)="takeOff(v, p.id)">{{ i.t('fin.sup.takeOff') }}</button>
                  }
                </li>
              }
            </ul>
          } @else {
            <p class="m-0 border-t border-line px-5 py-3 text-ink-muted">{{ i.t('fin.sup.noPayments') }}</p>
          }
        </section>
      }
    }
  `,
})
export class InvoicePage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly egp = fmtEgp;
  protected readonly state = invoiceState;
  protected readonly tone = PAY_TONE;
  protected readonly least = Math.min;
  protected readonly day0 = today();
  protected readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  protected readonly isNew = computed(() => this.id() === 'new');
  protected readonly accounts = query(() => ['fin-accounts'], () => api.finance.accounts());
  protected readonly q = query(() => (this.isNew() ? null : ['fin-invoice', this.id()]), (k) => api.finance.invoice(String(k[1])));
  protected readonly invoice = computed(() => (!this.isNew() && this.q.data()?.id === this.id() ? this.q.data()! : null));

  protected readonly supplier = signal('');
  protected readonly number = signal('');
  protected readonly tax = signal('');
  protected readonly phone = signal('');
  protected readonly date = signal(today());
  protected readonly due = signal('');
  protected readonly memo = signal('');
  protected readonly taxId = signal('');
  protected readonly opening = signal(false);
  protected readonly amount = signal('');
  protected readonly rows = signal<AccountRow[]>([accountRow()]);
  protected readonly changing = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly other = signal<Other | null>(null);
  /** The last save was refused only because another invoice looks like it. */
  protected readonly similar = signal(false);
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  protected readonly options = computed(() => costOptions(this.b, (this.accounts.data() ?? []).filter((a) => takesCosts(a.purpose))));
  protected readonly total = computed(() => rowsTotal(this.rows()));
  private readonly typed = debounced(computed(() => this.supplier().trim()));
  protected readonly found = query(() => (this.isNew() ? ['fin-suppliers', 'pick', this.typed()] : null), () => api.finance.suppliers({ q: this.typed() || undefined, active: true, limit: 20 }));
  private readonly match = (name: string) => this.found.data()?.items.find((s) => supplierKey(s.name) === supplierKey(name));
  protected readonly unknown = computed(() => this.typed().length > 1 && this.typed() === this.supplier().trim() && !this.found.loading() && !!this.found.data() && !this.match(this.typed()));

  constructor() {
    // Moving between invoices, or to a new one, starts clean.
    effect(() => {
      const isNew = this.isNew();
      this.id();
      untracked(() => {
        this.changing.set(false);
        this.reset();
        if (!isNew) return;
        if (!this.b.canWrite()) return void this.router.navigate(['/accounting/suppliers']);
        for (const s of [this.supplier, this.number, this.tax, this.phone, this.due, this.memo, this.taxId, this.amount]) s.set('');
        this.date.set(today());
        this.opening.set(false);
        this.rows.set([accountRow()]);
        const from = this.route.snapshot.queryParamMap.get('supplier');
        if (from) void api.finance.supplier(from).then((s) => this.supplier() || this.supplier.set(s.name));
      });
    });
  }

  protected reset() {
    this.error.set('');
    this.other.set(null);
    this.similar.set(false);
  }

  private async run(work: () => Promise<unknown>) {
    this.busy.set(true);
    const sure = this.similar();
    this.reset();
    try {
      await work();
      this.registry.invalidate('fin-invoices', 'fin-suppliers', 'fin-supplier', 'fin-supplier-summary', 'fin-entries', 'fin-history', 'fin-accounts');
    } catch (e) {
      const body = e instanceof ApiError ? (e.body as { code?: FinanceError; invoice?: Other }) : undefined;
      this.error.set(this.b.error(e));
      this.other.set(body?.invoice ?? null);
      this.similar.set(body?.code === 'INVOICE_SIMILAR' || (sure && !body?.invoice));
    } finally {
      this.busy.set(false);
    }
  }

  private need(key: string) {
    this.error.set(this.i.t('fin.sup.need.' + key));
  }

  protected add() {
    const name = this.supplier().trim();
    const tax = westernDigits(this.tax()).replace(/[\s-]/g, '');
    if (name.length < 2) return this.need('supplier');
    if (!this.number().trim()) return this.need('number');
    if (!this.date() || !this.due()) return this.need('date');
    if (this.memo().trim().length < 2) return this.need('memo');
    const amount = parseEgp(this.amount());
    if (this.opening() && !amount) return this.need('amount');
    const lines = this.opening() ? [] : readRows(this.b, this.rows(), this.options());
    if (typeof lines === 'string') return this.error.set(lines);
    const sure = this.similar();
    void this.run(async () => {
      // What was typed a moment ago may not have been looked up yet.
      const listed = this.match(name) ?? (await api.finance.suppliers({ q: name, active: true, limit: 20 })).items.find((s) => supplierKey(s.name) === supplierKey(name));
      if (!listed && tax && !/^\d{9}$/.test(tax)) throw new Error(this.i.t('fin.sup.need.tax'));
      const supplierId = listed?.id ?? (await api.finance.addSupplier({ name, taxNumber: tax || null, phone: this.phone().trim() || null })).id;
      if (!listed) await this.found.reload();
      const input: InvoiceInput = {
        supplierId,
        supplierNumber: this.number().trim(),
        date: this.date(),
        dueDate: this.due(),
        memo: this.memo().trim(),
        taxId: this.taxId().trim() || null,
        opening: this.opening(),
        amount: this.opening() ? amount! : undefined,
        lines,
        sure,
      };
      const made = await api.finance.addInvoice(input);
      this.flash.show(this.i.t('fin.sup.saved', { n: input.supplierNumber }));
      await this.router.navigate(['/accounting/suppliers/invoices', made.id], { replaceUrl: true });
    });
  }

  protected startChange(v: InvoiceDetail) {
    this.due.set(v.dueDate);
    this.taxId.set(v.taxId ?? '');
    this.changing.set(true);
  }
  protected change(v: InvoiceDetail) {
    if (!this.due()) return this.need('date');
    void this.run(async () => {
      this.q.set(await api.finance.updateInvoice(v.id, { dueDate: this.due(), taxId: this.taxId().trim() || null }));
      this.changing.set(false);
      this.flash.show(this.i.t('fin.sup.changed'));
    });
  }

  /** Not named `void`: a template reads that as JavaScript's own word, and the click does nothing. */
  protected async voidIt(v: InvoiceDetail) {
    const reason = await this.confirm.askReason({ title: this.i.t('fin.sup.voidTitle'), body: this.i.t('fin.sup.voidBody'), confirm: this.i.t('fin.sup.void'), danger: true, reasonLabel: this.i.t('fin.sup.voidWhy') });
    if (!reason) return;
    await this.run(async () => {
      this.q.set(await api.finance.voidInvoice(v.id, reason));
      this.flash.show(this.i.t('fin.sup.voided'));
    });
  }

  protected use(v: InvoiceDetail, paymentId: string, amount: number) {
    void this.run(async () => {
      this.q.set(await api.finance.settleInvoice(v.id, { paymentId, amount }));
      this.flash.show(this.i.t('fin.sup.used'));
    });
  }
  protected async takeOff(v: InvoiceDetail, paymentId: string) {
    if (!(await this.confirm.ask({ title: this.i.t('fin.sup.takeOffTitle'), body: this.i.t('fin.sup.takeOffBody'), confirm: this.i.t('fin.sup.takeOff') }))) return;
    await this.run(async () => {
      this.q.set(await api.finance.unsettleInvoice(v.id, paymentId));
      this.flash.show(this.i.t('fin.sup.takenOff'));
    });
  }
}
