import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtEgp, fmtPercent, parseEgp, SUPPLIER_TAX_KINDS, taxOn, type PaymentDetail, type PaymentInput, type SupplierHold } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { AccountLines, accountRow, costOptions, readRows, rowsTotal, toRows, type AccountRow } from './account-lines';
import { Approver } from './approver';
import { Books, today } from './books';
import { Decide, PAY_TONE } from './decide';
import { coversTotal, PayInvoices, type Covers } from './pay-invoices';
import { PayTeam, shareLine } from './pay-team';

/** One payment: the accountant's form, the approver's decision, and marking it paid. The id 'new' starts one. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AccountLines, Approver, Empty, Icon, Notice, PayInvoices, PayTeam, Select],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/payments" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">{{ heading() }}</h2>
      @if (payment(); as p) {
        <span class="chip" [class]="tone[p.status]">{{ i.t('fin.payStatus.' + p.status) }}</span>
      }
    </div>
    @if (q.error() && !payment()) {
      <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
    } @else if (!accounts.data() || (!isNew() && !payment())) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else if (editing()) {
      <form class="panel flex flex-col gap-4 p-5" (submit)="$event.preventDefault(); send()">
        @if (regular(); as r) {
          <p class="m-0 text-ink-muted">{{ i.t('fin.reg.from', { day: b.day(r.due) }) }}</p>
        } @else if (staff()) {
          <p class="m-0 text-ink-muted">{{ i.t('fin.staff.giveHint') }}</p>
        } @else if (isNew() && !supplier() && !team()) {
          <a class="link self-start" routerLink="/accounting/suppliers">{{ i.t('fin.sup.payHint') }}</a>
          <a class="link self-start" routerLink="/accounting/payments/new" [queryParams]="{ staff: 1 }">{{ i.t('fin.staff.payHint') }}</a>
        }
        <div class="flex flex-wrap gap-3">
          @if (staff() && staffPeople().length) {
            <label class="field flex-[1_1_220px]">{{ i.t('fin.staff.who') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="staffPeople()" [value]="staffId()" (valueChange)="staffId.set($event)" /></label>
          } @else {
            <label class="field flex-[1_1_220px]">{{ i.t(staff() ? 'fin.staff.who' : 'fin.payee') }}<input class="input" maxlength="160" [disabled]="!!supplier() || !!team()" [value]="payee()" (input)="payee.set(val($event))" /></label>
          }
          <label class="field flex-[2_1_280px]">{{ i.t('fin.payFor') }}<input class="input" maxlength="300" [value]="memo()" (input)="memo.set(val($event))" /></label>
        </div>
        <div class="flex flex-wrap gap-3">
          <label class="field flex-[1_1_220px]">{{ i.t('fin.how') }}<nv-select [options]="ways" [value]="how()" (valueChange)="setHow($event)" /></label>
          @if (how() === 'pass') {
            <label class="field flex-[2_1_280px]">{{ i.t('fin.pickCheque') }}<nv-select [placeholder]="i.t(received().length ? 'admin.choose' : 'fin.noPass')" [options]="received()" [value]="passId()" (valueChange)="pickCheque($event)" /></label>
          } @else {
            <label class="field flex-[1_1_220px]">{{ i.t(how() === 'cheque' ? 'fin.drawnOn' : 'fin.payFrom') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="moneyAccounts()" [value]="from()" (valueChange)="from.set($event)" /></label>
          }
          @if (how() === 'cheque') {
            <label class="field w-44">{{ i.t('fin.chequeNo') }}<input class="input" dir="ltr" maxlength="40" [value]="chequeNo()" (input)="chequeNo.set(val($event))" /></label>
            <label class="field w-44">{{ i.t('fin.chequeDate') }}<input class="input" type="date" [value]="due()" (input)="due.set(val($event))" /></label>
          } @else {
            <label class="field w-44">{{ i.t('fin.dueDateHint') }}<input class="input" type="date" [disabled]="already()" [value]="due()" (input)="due.set(val($event))" /></label>
          }
        </div>
        <label class="flex min-h-11 cursor-pointer items-start gap-3">
          <input type="checkbox" class="mt-0.5 h-5 w-5 accent-action" [checked]="already()" (change)="already.set(!already())" />
          <span><span class="font-medium">{{ i.t('fin.alreadyPaid') }}</span><span class="block text-[13px] text-ink-muted">{{ i.t('fin.alreadyPaidHint') }}</span></span>
        </label>
        @if (staff()) {
          <div class="flex flex-wrap gap-3">
            <label class="field w-44">{{ i.t('fin.amount') }}<input class="input" dir="ltr" inputmode="decimal" [value]="staffAmount()" (input)="staffAmount.set(val($event))" /></label>
            <label class="field w-44">{{ i.t('fin.staff.settleBy') }}<input class="input" type="date" [value]="settleBy()" (input)="settleBy.set(val($event))" /></label>
          </div>
        } @else if (team(); as t) {
          <nv-pay-team [person]="t" [payment]="payment()" [(covers)]="shares" />
        } @else if (supplier(); as sup) {
          <nv-pay-invoices [supplierId]="sup.id" [payment]="payment()" [first]="firstInvoice()" [(covers)]="covers" (beforeVat)="beforeVat.set($event)" />
          @if (holdOptions().length > 1) {
            <div class="flex flex-wrap items-start gap-3">
              <label class="field w-56">{{ i.t('fin.sup.hold.title') }}<nv-select [options]="holdOptions()" [value]="holdKind()" (valueChange)="setHold($event)" /></label>
              @if (holdKind()) {
                <label class="field w-56">{{ i.t('fin.sup.hold.amount') }}<input class="input" dir="ltr" inputmode="decimal" [value]="holdText()" (input)="holdTyped.set(val($event))" />
                  <span class="text-[13px] font-normal text-ink-muted">{{ i.t('fin.sup.hold.hint') }}</span></label>
              }
            </div>
          }
        } @else {
          <nv-account-lines [options]="options()" [legend]="i.t('fin.split')" [hint]="i.t('fin.splitHint')" [(rows)]="rows" />
        }
        <div class="rounded-lg bg-sunken px-4 py-3">{{ i.t('fin.total') }}: <b class="tabular"><bdi dir="ltr">{{ egp(total()) }}</bdi></b> {{ i.t('common.egp') }}
          @if (held(); as tax) {
            <span class="block text-[13px]">{{ i.t('fin.sup.hold.gets', { net: egp(total()), gross: egp(total() + tax), tax: egp(tax) }) }}</span>
          }
        </div>
        @if (error()) {
          <nv-notice tone="error">{{ error() }}</nv-notice>
        }
        <div class="flex flex-wrap items-center gap-2">
          <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('fin.sendToCeo') }}</button>
          @if (payment()) {
            <button type="button" class="btn btn-ghost" (click)="editing.set(false)">{{ i.t('common.cancel') }}</button>
            <span class="text-[13px] text-ink-muted">{{ i.t('fin.resendHint') }}</span>
          }
        </div>
      </form>
    } @else if (payment(); as p) {
      @if (p.status === 'PENDING' && b.approver.data() && !b.approver.data()!.approver) {
        <nv-approver />
      }
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap items-start gap-x-10 gap-y-3 px-5 py-4">
          <div class="min-w-0 flex-[1_1_260px]">
            @if (p.supplier; as sup) {
              <a class="link text-lg" [routerLink]="['/accounting/suppliers', sup.id]"><bdi>{{ b.text(p.payee) }}</bdi></a>
            } @else if (p.team; as t) {
              <a class="link text-lg" [routerLink]="['/accounting/commissions/pay-team', t.id]"><bdi>{{ b.text(p.payee) }}</bdi></a>
            } @else {
              <div class="text-lg font-semibold"><bdi>{{ b.text(p.payee) }}</bdi></div>
              @if (p.payroll; as r) {
                <a class="link" [routerLink]="['/payroll', r.month]">{{ i.t('nav.payroll') }}: {{ b.month(r.month) }}</a>
              }
            }
            <div class="text-ink-muted"><bdi>{{ b.text(p.memo) }}</bdi></div>
          </div>
          <div class="tabular text-[28px] leading-9 font-medium"><bdi dir="ltr">{{ egp(p.amount) }}</bdi><span class="ms-2 text-base text-ink-muted">{{ i.t('common.egp') }}</span></div>
        </div>
        @if (p.alreadyPaid && p.status !== 'PAID') {
          <nv-notice tone="warn" class="mx-5 mb-4">{{ i.t('fin.alreadyPaid') }}</nv-notice>
        }
        <dl class="m-0 flex flex-wrap gap-x-10 gap-y-3 border-t border-line px-5 py-4">
          @if (p.cheque; as c) {
            <div>
              <dt class="text-[13px] text-ink-muted">{{ i.t('fin.how') }}</dt>
              <dd class="m-0">
                @if (c.passes; as x) {
                  {{ i.t('fin.passOf', { n: c.number, party: x.party }) }}<span class="block text-[13px] text-ink-muted">{{ i.t('fin.chequeOf', { n: c.number, bank: x.bank, day: b.day(x.dueDate) }) }}</span>
                } @else {
                  {{ i.t('fin.chequeOf', { n: c.number, bank: c.bankAccount ? b.name(c.bankAccount) : '', day: b.day(p.dueDate!) }) }}
                }
                @if (c.passes?.id ?? c.chequeId; as id) {
                  <a class="link block" [routerLink]="['/accounting/cheques', id]">{{ i.t('fin.openCheque') }}</a>
                }
              </dd>
            </div>
          } @else if (p.moneyAccount; as m) {
            <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.payFrom') }}</dt><dd class="m-0">{{ m.code }} {{ b.name(m) }}</dd></div>
          }
          @if (p.dueDate && !p.cheque?.bankAccount) {
            <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.dueDate') }}</dt><dd class="m-0">{{ b.day(p.dueDate) }}</dd></div>
          }
          @if (p.regular; as r) {
            <a class="link self-end" routerLink="/accounting/payments/regular">{{ i.t('fin.reg.from', { day: b.day(r.due) }) }}</a>
          }
          @if (p.settleBy) {
            <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.staff.settleBy') }}</dt><dd class="m-0">{{ b.day(p.settleBy) }}</dd></div>
          }
          @if (p.paidOn) {
            <div><dt class="text-[13px] text-ink-muted">{{ i.t(p.cheque ? 'fin.handedOn' : 'fin.paidOn') }}</dt><dd class="m-0">{{ b.day(p.paidOn) }}</dd></div>
          }
          @if (p.reference) {
            <div><dt class="text-[13px] text-ink-muted">{{ i.t('fin.reference') }}</dt><dd class="m-0"><bdi>{{ p.reference }}</bdi></dd></div>
          }
          <div class="self-end">{{ i.t('fin.madeBy', { name: p.preparedByName, at: i.dt(p.createdAt) }) }}</div>
          @if (p.settleBy && p.status === 'PAID') {
            <a class="link self-end" [routerLink]="['/accounting/staff-cash', p.id]">{{ i.t('fin.staff.open1') }}</a>
          }
          @if (p.reverses; as e) {
            <a class="link self-end" [routerLink]="['/accounting/entries', e.id]">{{ i.t('fin.undoes', { n: e.number }) }}</a>
          }
          @if (p.entry; as e) {
            <a class="link self-end" [routerLink]="['/accounting/entries', e.id]">{{ i.t('fin.entryN', { n: e.number }) }}</a>
          }
        </dl>
        @if (p.team; as t) {
          <ul class="m-0 list-none p-0">
            @for (s of t.shares; track s.id) {
              <li class="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-line px-5 py-3">
                <span class="min-w-0 flex-[1_1_220px]"><a class="link" [routerLink]="['/accounting/commissions/deals', s.dealId]"><bdi>{{ s.unit }}</bdi></a> · <bdi>{{ s.clientName }}</bdi>
                  <span class="block text-[13px] text-ink-muted">{{ share(s) }}</span>
                  @if (s.usual !== null) {
                    <span class="block text-[13px] font-medium text-clock-ink">{{ i.t('fin.com.pay.unusualBy', { p: pct(s.percent), usual: pct(s.usual) }) }}</span>
                  }
                </span>
                <span class="text-end"><b class="tabular"><bdi dir="ltr">{{ egp(s.paying) }}</bdi></b>
                  @if (s.paying < s.amount) {
                    <span class="tabular block text-[13px] text-ink-muted">{{ i.t('fin.com.pay.ofShare', { total: egp(s.amount) }) }}</span>
                  }
                </span>
              </li>
            }
          </ul>
        } @else if (p.supplier) {
          <ul class="m-0 list-none p-0">
            @for (v of p.invoices; track v.id) {
              <li class="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-line px-5 py-3">
                <span class="min-w-0 flex-[1_1_220px]"><a class="link" [routerLink]="['/accounting/suppliers/invoices', v.id]"><bdi>{{ i.t('fin.sup.title', { n: v.supplierNumber }) }}</bdi></a><span class="block text-[13px] text-ink-muted">{{ b.day(v.date) }}</span></span>
                <span class="text-end"><b class="tabular"><bdi dir="ltr">{{ egp(v.amount) }}</bdi></b>
                  @if (v.amount < v.total) {
                    <span class="tabular block text-[13px] text-ink-muted">{{ i.t('fin.sup.ofTotal', { total: egp(v.total) }) }}</span>
                  }
                </span>
              </li>
            }
            @if (ahead(p); as n) {
              <li class="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-line px-5 py-3">
                <span class="flex-[1_1_220px]">{{ i.t('fin.sup.payAhead') }}</span><b class="tabular"><bdi dir="ltr">{{ egp(n) }}</bdi></b>
              </li>
            }
            @if (p.held; as h) {
              <li class="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-line px-5 py-3">
                <span class="flex-[1_1_220px]">{{ i.t('fin.sup.hold.line', { kind: i.t('fin.sup.hold.kind.' + h.kind) }) }}</span><b class="tabular"><bdi dir="ltr">{{ egp(-h.amount) }}</bdi></b>
              </li>
            }
          </ul>
        } @else {
          <table class="table-std border-t border-line">
            <thead><tr><th>{{ i.t('fin.account') }}</th><th class="text-end!">{{ i.t('fin.amount') }}</th></tr></thead>
            <tbody>
              @for (l of p.lines; track $index) {
                <tr>
                  <td>{{ l.accountCode }} {{ i.locale === 'ar' ? l.accountNameAr : l.accountNameEn }}@if (l.memo) {<span class="block text-xs text-ink-muted"><bdi>{{ b.text(l.memo) }}</bdi></span>}</td>
                  <td class="text-end whitespace-nowrap"><bdi dir="ltr">{{ egp(l.amount) }}</bdi></td>
                </tr>
              }
            </tbody>
          </table>
        }
        @if (p.decisions.length) {
          <div class="border-t border-line px-5 py-4">
            <h3 class="m-0 text-[13px] font-medium text-ink-muted">{{ i.t('fin.decisions') }}</h3>
            <ul class="m-0 mt-1 flex list-none flex-col gap-2 p-0">
              @for (d of p.decisions; track $index) {
                <li>
                  {{ i.t(d.decision === 'APPROVED' ? 'fin.approvedBy' : 'fin.rejectedBy', { name: d.byName, at: i.dt(d.at) }) }}
                  @if (d.forName) { · {{ i.t('fin.standingFor', { name: d.forName }) }} }
                  @if (d.version !== p.version) { <span class="text-ink-muted">({{ i.t('fin.oldVersion') }})</span> }
                  @if (d.reason) { <span class="block text-ink-muted"><bdi>{{ d.reason }}</bdi></span> }
                </li>
              }
            </ul>
          </div>
        }
        @if (error()) {
          <nv-notice tone="error" class="mx-5 mb-4">{{ error() }}</nv-notice>
        }
        @if (paying()) {
          <form class="flex flex-col gap-3 border-t border-line px-5 py-4" (submit)="$event.preventDefault(); markPaid(p)">
            <p class="m-0 text-ink-muted">{{ i.t(p.cheque ? 'fin.handedBody' : 'fin.markPaidBody') }}</p>
            <div class="flex flex-wrap gap-3">
              <label class="field w-44">{{ i.t(p.cheque ? 'fin.handedOn' : 'fin.paidOn') }}<input class="input" type="date" [max]="day0" [value]="date()" (input)="date.set(val($event))" /></label>
              @if (!p.cheque) {
                <label class="field flex-[1_1_220px]">{{ i.t('fin.referenceHint') }}<input class="input" maxlength="120" [value]="reference()" (input)="reference.set(val($event))" /></label>
              }
            </div>
            <div class="flex gap-2">
              <button type="submit" class="btn btn-primary" [disabled]="busy() || !date()">{{ i.t(p.cheque ? 'fin.handedOver' : 'fin.markPaid') }}</button>
              <button type="button" class="btn btn-ghost" (click)="paying.set(false)">{{ i.t('common.cancel') }}</button>
            </div>
          </form>
        } @else if (b.canWrite() || b.approver.data()?.canApprove) {
          <div class="flex flex-wrap gap-2 border-t border-line px-5 py-4 empty:hidden">
            <!-- The salaries of a month are approved, sent back and taken back in Payroll. -->
            @if (b.approver.data()?.canApprove && !p.payroll) {
              @if (p.status === 'PENDING') {
                <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="decide(p, 'APPROVED')">{{ i.t('fin.approve') }}</button>
                <button type="button" class="btn btn-move" [disabled]="busy()" (click)="decide(p, 'REJECTED')">{{ i.t('fin.reject') }}</button>
              } @else if (p.status === 'APPROVED') {
                <button type="button" class="btn btn-move" [disabled]="busy()" (click)="decide(p, 'REJECTED')">{{ i.t('fin.withdraw') }}</button>
              }
            }
            @if (b.canWrite() && p.status !== 'PAID' && p.status !== 'CANCELLED') {
              @if (p.status === 'APPROVED') {
                <button type="button" class="btn btn-primary" (click)="startPaying()">{{ i.t(p.cheque ? 'fin.handedOver' : 'fin.markPaid') }}</button>
              }
              @if (p.kind === 'PAYMENT' && !p.payroll) {
                <button type="button" class="btn btn-secondary" (click)="edit(p)">{{ i.t('common.edit') }}</button>
              }
              @if (!p.payroll) {
                <button type="button" class="btn btn-move ms-auto" [disabled]="busy()" (click)="cancel(p)">{{ i.t('fin.cancelPayment') }}</button>
              }
            }
          </div>
        }
      </section>
    }
  `,
})
export class PaymentPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly router = inject(Router);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  private readonly decider = inject(Decide);
  protected readonly egp = fmtEgp;
  protected readonly tone = PAY_TONE;
  protected readonly day0 = today();
  private readonly route = inject(ActivatedRoute);
  protected readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  private readonly asStaff = toSignal(this.route.queryParamMap.pipe(map((p) => p.has('staff'))), { requireSync: true });
  protected readonly isNew = computed(() => this.id() === 'new');
  protected readonly accounts = query(() => ['fin-accounts'], () => api.finance.accounts());
  protected readonly q = query(() => (this.isNew() ? null : ['fin-payment', this.id()]), (k) => api.finance.payment(String(k[1])));
  protected readonly payment = computed(() => (!this.isNew() && this.q.data()?.id === this.id() ? this.q.data()! : null));
  protected readonly heading = computed(() => {
    const p = this.payment();
    return p ? this.i.t(this.editing() ? 'fin.editPayment' : 'fin.paymentN', { n: p.number }) : this.i.t(this.staff() ? 'fin.staff.give' : 'fin.newPayment');
  });

  protected readonly editing = signal(false);
  protected readonly payee = signal('');
  protected readonly memo = signal('');
  protected readonly from = signal('');
  protected readonly due = signal('');
  protected readonly how = signal<'cash' | 'cheque' | 'pass'>('cash');
  protected readonly ways: SelectOption[] = [
    { value: 'cash', label: this.i.t('fin.howCash') },
    { value: 'cheque', label: this.i.t('fin.howCheque') },
    { value: 'pass', label: this.i.t('fin.howPass') },
  ];
  protected readonly chequeNo = signal('');
  protected readonly passId = signal('');
  private readonly waiting = query(() => (this.editing() && this.how() === 'pass' ? ['fin-cheques', 'pass'] : null), () => api.finance.cheques({ direction: 'IN', status: 'WAITING', limit: 100 }));
  protected readonly received = computed<SelectOption[]>(() =>
    (this.waiting.data()?.items ?? []).map((c) => ({ value: c.id, label: `${c.number}, ${c.party}, ${fmtEgp(c.amount)}, ${this.b.day(c.dueDate)}` })),
  );
  protected readonly already = signal(false);
  protected readonly rows = signal<AccountRow[]>([accountRow()]);
  /** Paying a supplier: the payee is theirs, and the amounts come from their invoices. */
  protected readonly supplier = signal<{ id: string; name: string } | null>(null);
  /** Prepared from a regular payment, for this date. */
  protected readonly regular = signal<{ id: string; due: string } | null>(null);
  /** Staff cash: someone takes it to spend for the company, and settles it by a date. */
  protected readonly staff = signal(false);
  protected readonly staffAmount = signal('');
  /** The employee who takes the cash. Companies that keep no employee files have no list, and type the name. */
  protected readonly staffId = signal('');
  private readonly people = query(() => (this.staff() && this.editing() ? ['fin-staff-people'] : null), () => api.finance.staffCashPeople());
  protected readonly staffPeople = computed<SelectOption[]>(() => {
    const list = (this.people.data() ?? []).map((p) => ({ value: p.id, label: p.name }));
    const kept = this.payment();
    // Someone who left since stays on a payment prepared for them.
    if (list.length && kept?.staffEmployeeId && !list.some((o) => o.value === kept.staffEmployeeId)) list.push({ value: kept.staffEmployeeId, label: kept.payee });
    return list;
  });
  protected readonly settleBy = signal('');
  protected readonly firstInvoice = signal<string | null>(null);
  protected readonly covers = signal<Covers>({ invoices: {}, ahead: '' });
  private readonly picker = viewChild(PayInvoices);
  protected readonly ahead = (p: PaymentDetail) => p.amount + (p.held?.amount ?? 0) - p.invoices.reduce((n, v) => n + v.amount, 0);
  /** Tax to hold back from the supplier. The amount follows the rate until the accountant types another. */
  protected readonly holdKind = signal<SupplierHold['kind'] | ''>('');
  protected readonly beforeVat = signal(0);
  protected readonly holdTyped = signal<string | null>(null);
  private readonly taxes = query(() => (this.supplier() ? ['fin-taxes'] : null), () => api.finance.taxes());
  /** Only what has a rate, so there is nothing to choose until the accountant enters one. */
  protected readonly holdOptions = computed<SelectOption[]>(() => {
    const now = this.taxes.data()?.now;
    const kept = this.payment()?.held?.kind;
    const kinds = SUPPLIER_TAX_KINDS.filter((k) => now?.[k]?.percent || k === kept);
    const name = (k: SupplierHold['kind']) => this.i.t(`fin.sup.hold.kind.${k}`);
    return [{ value: '', label: this.i.t('fin.sup.hold.none') }, ...kinds.map((k) => ({ value: k, label: now?.[k]?.percent ? this.i.t('fin.sup.hold.option', { kind: name(k), p: fmtPercent(now[k].percent) }) : name(k) }))];
  });
  protected readonly holdText = computed(() => {
    const kind = this.holdKind();
    if (!kind) return '';
    const n = taxOn(this.beforeVat(), this.taxes.data()?.now[kind]?.percent ?? 0);
    return this.holdTyped() ?? (n ? fmtEgp(n) : '');
  });
  protected readonly held = computed(() => (this.supplier() ? (parseEgp(this.holdText()) ?? 0) : 0));
  protected setHold(kind: string) {
    this.holdKind.set(kind as SupplierHold['kind'] | '');
    this.holdTyped.set(null);
  }
  /** Paying someone of the sales team: the amounts come from their shares of commission. */
  protected readonly team = signal<{ id: string; name: string } | null>(null);
  protected readonly shares = signal<Record<string, string>>({});
  private readonly sharePicker = viewChild(PayTeam);
  protected share = (s: Parameters<typeof shareLine>[1]) => shareLine(this.b, s);
  protected readonly pct = fmtPercent;
  protected readonly paying = signal(false);
  protected readonly date = signal(today());
  protected readonly reference = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  private readonly open = computed(() => (this.accounts.data() ?? []).filter((a) => a.isLeaf && a.active));
  protected readonly moneyAccounts = computed<SelectOption[]>(() => this.open().filter((a) => a.moneyKind === 'CASH').map((a) => ({ value: a.id, label: `${a.code} ${this.b.name(a)}` })));
  protected readonly options = computed(() => costOptions(this.b, (this.accounts.data() ?? []).filter((a) => a.purpose !== 'STAFF_CASH')));
  protected readonly total = computed(() => (this.staff() ? (parseEgp(this.staffAmount()) ?? 0) : this.team() ? Object.values(this.shares()).reduce((n, t) => n + (parseEgp(t) ?? 0), 0) : this.supplier() ? coversTotal(this.covers()) - this.held() : rowsTotal(this.rows())));

  constructor() {
    // Moving between payments, or to a new one, starts clean.
    effect(() => {
      const isNew = this.isNew();
      this.id();
      const staff = this.asStaff();
      untracked(() => {
        this.editing.set(isNew && this.b.canWrite());
        this.paying.set(false);
        this.error.set('');
        this.setHow('cash');
        const from = this.route.snapshot.queryParamMap;
        if (isNew && from.get('amount')) {
          // A line on the bank statement that the books don't have: the money already left.
          this.from.set(from.get('from') ?? '');
          this.memo.set(from.get('memo') ?? '');
          this.already.set(from.get('owed') === null);
          this.rows.set([accountRow({ amount: fmtEgp(Number(from.get('amount'))) })]);
        }
        this.regular.set(null);
        const regular = isNew ? from.get('regular') : null;
        if (regular) void this.payRegular(regular);
        this.staff.set(isNew && staff);
        this.staffAmount.set('');
        this.staffId.set('');
        this.settleBy.set('');
        if (isNew && from.get('payee')) this.payee.set(from.get('payee')!);
        this.supplier.set(null);
        this.covers.set({ invoices: {}, ahead: '' });
        this.setHold('');
        this.firstInvoice.set(isNew ? from.get('invoice') : null);
        this.team.set(null);
        this.shares.set({});
        const person = isNew ? from.get('team') : null;
        if (person) void this.payTeam(person);
        const sup = isNew ? from.get('supplier') : null;
        if (sup) void this.paySupplier(sup, from.get('invoice'));
        if (isNew && !this.b.canWrite()) void this.router.navigate(['/accounting/payments']);
      });
    });
  }

  private async payRegular(id: string) {
    try {
      const r = await api.finance.regular(id);
      this.regular.set({ id: r.id, due: r.nextDue });
      this.payee.set(r.payee);
      this.memo.set(`${r.memo}, ${this.b.day(r.nextDue)}`);
      this.from.set(r.moneyAccountId);
      this.due.set(r.nextDue);
      this.rows.set(toRows(this.b, r.lines));
    } catch (e) {
      this.error.set(this.b.error(e));
    }
  }

  /** Starts with everything they can be paid now. */
  private async payTeam(id: string) {
    try {
      const t = await api.finance.teamOwedTo(id);
      this.team.set({ id: t.id, name: t.name });
      this.payee.set(t.name);
      this.memo.set(this.i.t('fin.com.pay.memo'));
      this.shares.set(Object.fromEntries(t.shares.filter((s) => s.payable).map((s) => [s.id, fmtEgp(s.payable)])));
    } catch (e) {
      this.error.set(this.b.error(e));
    }
  }

  private async paySupplier(id: string, invoice: string | null) {
    try {
      const [s, v] = await Promise.all([api.finance.supplier(id), invoice ? api.finance.invoice(invoice) : null]);
      this.supplier.set({ id: s.id, name: s.name });
      this.payee.set(s.name);
      if (v) this.memo.set(`${this.i.t('fin.sup.title', { n: v.supplierNumber })}: ${v.memo}`);
    } catch (e) {
      this.error.set(this.b.error(e));
    }
  }

  protected setHow(way: string) {
    this.how.set(way as 'cash' | 'cheque' | 'pass');
    this.chequeNo.set('');
    this.passId.set('');
  }
  /** Passing one on pays its whole amount, so the first line starts with it. */
  protected pickCheque(id: string) {
    this.passId.set(id);
    const c = this.waiting.data()?.items.find((x) => x.id === id);
    if (c && this.rows().length === 1) this.rows.update(([r]) => [{ ...r, amount: fmtEgp(c.amount) }]);
  }

  protected edit(p: PaymentDetail) {
    this.error.set('');
    this.payee.set(p.payee);
    this.memo.set(p.memo);
    this.how.set(p.cheque?.passes ? 'pass' : p.cheque ? 'cheque' : 'cash');
    this.from.set((p.cheque ? p.cheque.bankAccount?.id : p.moneyAccount?.id) ?? '');
    this.chequeNo.set(p.cheque?.passes ? '' : (p.cheque?.number ?? ''));
    this.passId.set(p.cheque?.passes?.id ?? '');
    this.due.set(p.dueDate ?? '');
    this.already.set(p.alreadyPaid);
    this.regular.set(p.regular);
    this.staff.set(!!p.settleBy);
    this.staffAmount.set(fmtEgp(p.amount));
    this.staffId.set(p.staffEmployeeId ?? '');
    this.settleBy.set(p.settleBy ?? '');
    this.team.set(p.team);
    this.shares.set(Object.fromEntries((p.team?.shares ?? []).map((s) => [s.id, fmtEgp(s.paying)])));
    this.supplier.set(p.supplier);
    this.covers.set({ invoices: Object.fromEntries(p.invoices.map((v) => [v.id, fmtEgp(v.amount)])), ahead: p.supplier && this.ahead(p) ? fmtEgp(this.ahead(p)) : '' });
    this.setHold(p.held?.kind ?? '');
    if (p.held) this.holdTyped.set(fmtEgp(p.held.amount));
    this.rows.set(p.supplier ? [accountRow()] : toRows(this.b, p.lines));
    this.editing.set(true);
  }

  private stop(text: string): null {
    this.error.set(text);
    return null;
  }
  private read(): PaymentInput | null {
    const need = (key: string) => this.stop(`${this.i.t(key)}: ${this.i.t('fin.required')}`);
    const picks = this.staff() && this.staffPeople().length > 0;
    const payee = picks ? (this.staffPeople().find((o) => o.value === this.staffId())?.label ?? '') : this.payee().trim();
    if (picks && !payee) return this.stop(this.i.t('fin.err.STAFF_PERSON'));
    const memo = this.memo().trim();
    if (payee.length < 2) return need('fin.payee');
    if (memo.length < 2) return need('fin.payFor');
    const how = this.how();
    if (how === 'pass' ? !this.passId() : !this.from()) return how === 'pass' ? need('fin.pickCheque') : this.stop(this.i.t('fin.noMoneyAccount'));
    if (how === 'cheque' && (!this.chequeNo().trim() || !this.due())) return this.stop(this.i.t('fin.err.CHEQUE_DETAILS'));
    const amount = parseEgp(this.staffAmount());
    if (this.staff() && !amount) return this.stop(this.i.t('fin.staff.need.amount'));
    if (this.staff() && !this.settleBy()) return this.stop(this.i.t('fin.staff.need.by'));
    const staff = this.staff() ? { amount: amount!, settleBy: this.settleBy(), employeeId: picks ? this.staffId() : undefined } : null;
    const team = this.team() ? this.sharePicker()!.read() : null;
    if (typeof team === 'string') return this.stop(team);
    const supplier = this.supplier() ? this.picker()!.read() : null;
    if (typeof supplier === 'string') return this.stop(supplier);
    const kind = this.holdKind();
    if (supplier && kind) {
      const tax = this.held();
      if (!tax || this.total() <= 0) return this.stop(this.i.t('fin.sup.hold.bad'));
      supplier.held = { kind, amount: tax };
    }
    const lines = supplier || staff || team ? [] : readRows(this.b, this.rows(), this.options());
    if (typeof lines === 'string') return this.stop(lines);
    return {
      payee,
      memo,
      moneyAccountId: how === 'pass' ? null : this.from(),
      chequeNumber: how === 'cheque' ? this.chequeNo().trim() : null,
      passChequeId: how === 'pass' ? this.passId() : null,
      alreadyPaid: this.already(),
      dueDate: this.already() && how !== 'cheque' ? null : this.due() || null,
      supplier,
      regular: this.regular(),
      staff,
      team,
      lines,
    };
  }

  private async run(work: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await work();
      this.registry.invalidate('fin-approver', 'fin-invoices', 'fin-invoice', 'fin-suppliers', 'fin-supplier', 'fin-supplier-summary', 'fin-staff', 'fin-staff-one', 'fin-staff-summary', 'fin-regulars', 'fin-team-owed', 'fin-team-one', 'fin-com-summary');
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected send() {
    const input = this.read();
    if (!input) return;
    void this.run(async () => {
      const p = this.payment();
      const made = p ? { id: p.id, number: p.number } : await api.finance.createPayment(input);
      if (p) await api.finance.updatePayment(p.id, input);
      this.flash.show(this.i.t('fin.sent', { n: made.number }));
      if (p) {
        this.editing.set(false);
        await this.q.reload();
      } else await this.router.navigate(['/accounting/payments', made.id], { replaceUrl: true });
    });
  }
  protected decide(p: PaymentDetail, decision: 'APPROVED' | 'REJECTED') {
    void this.run(async () => {
      try {
        await this.decider.ask(this.b, [p], decision);
      } catch (e) {
        await this.q.reload();
        throw e;
      }
    });
  }
  protected startPaying() {
    this.date.set(today());
    this.reference.set('');
    this.error.set('');
    this.paying.set(true);
  }
  protected markPaid(p: PaymentDetail) {
    void this.run(async () => {
      const r = await api.finance.markPaid(p.id, { date: this.date(), reference: this.reference().trim() || null });
      this.paying.set(false);
      await Promise.all([this.q.reload(), this.b.q.reload()]);
      this.registry.invalidate('fin-cheques', 'fin-cheque', 'fin-cheque-summary');
      this.flash.show(this.i.t(p.cheque?.bankAccount ? 'fin.handedDone' : 'fin.paidDone', { n: r.number }));
    });
  }
  protected async cancel(p: PaymentDetail) {
    if (!(await this.confirm.ask({ title: `${this.i.t('fin.cancelPayment')}: ${this.b.text(p.payee)}`, body: this.i.t('fin.cancelBody'), confirm: this.i.t('fin.cancelPayment'), cancel: this.i.t('fin.keep'), danger: true }))) return;
    await this.run(async () => {
      await api.finance.cancelPayment(p.id);
      await this.q.reload();
      this.flash.show(this.i.t('fin.cancelledDone'));
    });
  }
}
