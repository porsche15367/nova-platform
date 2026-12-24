import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { fmtEgp, fmtPercent, parseEgp, taxOn, type ReceiptInput } from '@nova/shared';
import { api, pagedQuery, query, QueryRegistry } from '../../core/api';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { LoadMore } from '../../ui/paging';
import { Books, today } from './books';
import { COMMISSION_KEYS, partLine } from './commissions';

/** Deals that name no developer are listed together under this value. */
const NONE = '-';

/** Money from a developer, and the parts of commission it pays. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, LoadMore, Notice, Select],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/commissions" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">{{ i.t('fin.com.recTitle') }}</h2>
    </div>
    @if (developers.error() && !developers.data()) {
      <nv-notice tone="error">{{ b.error(developers.error()) }}</nv-notice>
    } @else if (!developers.data() || !accounts.data()) {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    } @else if (!developers.data()!.length) {
      <nv-empty>{{ i.t('fin.com.none.DEVELOPERS') }}</nv-empty>
    } @else {
      <form class="panel flex flex-col gap-5 p-5" (submit)="$event.preventDefault(); save()">
        <div class="flex flex-wrap gap-3">
          <label class="field flex-[1_1_220px]">{{ i.t('fin.com.developer') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="names()" [value]="developer()" (valueChange)="choose($event)" /></label>
          <label class="field flex-[1_1_220px]">{{ i.t('fin.com.payer') }}<input class="input" maxlength="160" [value]="payer()" (input)="payer.set(val($event))" /></label>
          <label class="field w-44">{{ i.t('fin.com.date') }}<input class="input" type="date" [value]="date()" (input)="date.set(val($event))" /></label>
        </div>
        @if (developer()) {
          <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
            <legend class="mb-1 p-0 text-[13px] font-medium">{{ i.t('fin.com.covers') }}</legend>
            @if (owed.error() && !owed.data()) {
              <nv-notice tone="error">{{ b.error(owed.error()) }}</nv-notice>
            } @else if (!owed.data()) {
              <p class="m-0 text-ink-muted">{{ i.t('common.loading') }}</p>
            }
            @for (r of owed.data(); track r.part!.id) {
              @let p = r.part!;
              <div class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line px-4 py-2">
                <label class="flex min-h-11 flex-[1_1_240px] cursor-pointer items-center gap-3">
                  <input type="checkbox" class="h-5 w-5 accent-action" [checked]="covers()[p.id] !== undefined" (change)="tick(p.id, p.left)" />
                  <span class="min-w-0"><span class="block font-medium"><bdi>{{ r.unit }}</bdi>@if (r.project) { · <bdi>{{ r.project }}</bdi> }</span>
                    <span class="block text-[13px] text-ink-muted"><bdi>{{ r.clientName }}</bdi> · {{ i.t('fin.com.partOf', { n: p.position + 1 }) }}</span>
                    <span class="block text-[13px]" [class]="p.daysLate ? 'text-urgent' : 'text-ink-muted'">{{ line(p) }}</span></span>
                </label>
                <span class="flex items-center gap-2">
                  <input class="input w-36 text-end" dir="ltr" inputmode="decimal" [attr.aria-label]="i.t('fin.amount') + ' ' + r.unit" [value]="covers()[p.id] ?? ''" (input)="type(p.id, val($event))" />
                  <span class="tabular text-[13px] text-ink-muted">{{ i.t('fin.com.of', { total: egp(p.left) }) }}</span>
                </span>
              </div>
            } @empty {
              @if (owed.data()) {
                <p class="m-0 text-ink-muted">{{ i.t('fin.com.nothingOwed') }}</p>
              }
            }
            @if (owed.hasMore()) {
              <nv-load-more [shown]="owed.data()!.length" [hasMore]="true" [loading]="owed.loadingMore()" (more)="owed.loadMore()" />
            }
          </fieldset>
          <label class="field max-w-md">{{ i.t('fin.com.withheld') }}<input class="input w-44" dir="ltr" inputmode="decimal" [value]="withheld()" (input)="withheld.set(val($event))" />
            <span class="text-[13px] font-normal text-ink-muted">{{ i.t('fin.com.withheldHint') }}</span></label>
          @if (holds(); as h) {
            <p class="m-0 text-[13px]">{{ i.t('fin.com.vat.holds', { p: h.percent, amount: egp(h.amount) }) }} <button type="button" class="link cursor-pointer border-0 bg-transparent p-0" (click)="withheld.set(egp(h.amount))">{{ i.t('fin.com.vat.use') }}</button></p>
          }
          @if (money() !== 0) {
            <fieldset class="m-0 flex flex-col gap-3 border-0 p-0">
              <legend class="mb-1 p-0 text-[13px] font-medium">{{ i.t('fin.com.how') }}</legend>
              <div class="flex flex-wrap gap-2">
                @for (c of [false, true]; track c) {
                  <button type="button" class="btn btn-sm" [class]="cheque() === c ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="cheque() === c" (click)="cheque.set(c)">{{ i.t(c ? 'fin.com.cheque' : 'fin.com.transfer') }}</button>
                }
              </div>
              @if (cheque()) {
                <div class="flex flex-wrap gap-3">
                  <label class="field w-48">{{ i.t('fin.chequeNo') }}<input class="input" dir="ltr" maxlength="40" [value]="number()" (input)="number.set(val($event))" /></label>
                  <label class="field flex-[1_1_200px]">{{ i.t('fin.chq.bank') }}<input class="input" maxlength="80" [value]="bank()" (input)="bank.set(val($event))" /></label>
                  <label class="field w-44">{{ i.t('fin.chequeDate') }}<input class="input" type="date" [value]="chequeDate()" (input)="chequeDate.set(val($event))" /></label>
                </div>
              } @else {
                <label class="field max-w-md">{{ i.t('fin.com.into') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="accountsIn()" [value]="into()" (valueChange)="into.set($event)" /></label>
              }
            </fieldset>
          }
          <div class="flex flex-wrap gap-x-8 gap-y-1 rounded-lg bg-sunken px-4 py-3">
            <span>{{ i.t('fin.com.sum') }}: <b class="tabular"><bdi dir="ltr">{{ egp(total()) }}</bdi></b></span>
            <span>{{ i.t(cheque() ? 'fin.com.chequeFor' : 'fin.com.comesIn') }}: <b class="tabular"><bdi dir="ltr">{{ egp(money() > 0 ? money() : 0) }}</bdi></b> {{ i.t('common.egp') }}</span>
          </div>
        }
        @if (error()) {
          <nv-notice tone="error">{{ error() }}</nv-notice>
        }
        <button type="submit" class="btn btn-primary self-start" [disabled]="busy() || !developer()">{{ i.t('fin.com.recSave') }}</button>
      </form>
    }
  `,
})
export class CommissionReceivePage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly router = inject(Router);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  private readonly from = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly egp = fmtEgp;
  protected readonly developers = query(() => ['fin-com-developers'], () => api.finance.commissionDevelopers());
  protected readonly accounts = query(() => ['fin-accounts'], () => api.finance.accounts());
  protected readonly names = computed<SelectOption[]>(() => (this.developers.data() ?? []).map((d) => ({ value: d.developer?.toLowerCase() ?? NONE, label: `${d.developer ?? this.i.t('fin.com.noDeveloper')}: ${fmtEgp(d.owed)}` })));
  protected readonly accountsIn = computed<SelectOption[]>(() => (this.accounts.data() ?? []).filter((a) => a.isLeaf && a.active && a.moneyKind === 'CASH').map((a) => ({ value: a.id, label: `${a.code} ${this.b.name(a)}` })));

  protected readonly developer = signal('');
  protected readonly owed = pagedQuery(
    () => (this.developer() ? ['fin-com', 'receive', this.developer()] : null),
    (_k, cursor) => api.finance.commissions({ view: 'OWED', developer: this.developer() === NONE ? '' : this.developer(), limit: 100, cursor }),
    { idOf: (r) => r.part!.id },
  );
  protected readonly payer = signal('');
  protected readonly date = signal(today());
  protected readonly covers = signal<Record<string, string>>({});
  protected readonly withheld = signal('');
  protected readonly cheque = signal(false);
  protected readonly into = signal('');
  protected readonly number = signal('');
  protected readonly bank = signal('');
  protected readonly chequeDate = signal('');
  protected readonly total = computed(() => Object.values(this.covers()).reduce((n, t) => n + (parseEgp(t) ?? 0), 0));
  private readonly taxes = query(() => ['fin-taxes'], () => api.finance.taxes());
  /** What the developer would hold back of the parts ticked: the rate counts on the commission without its VAT. */
  protected readonly holds = computed(() => {
    const percent = this.taxes.data()?.now.DEVELOPER_HOLDS?.percent;
    if (!percent || !this.total()) return null;
    const net = (this.owed.data() ?? []).reduce((n, r) => n + ((parseEgp(this.covers()[r.part!.id] ?? '') ?? 0) * r.part!.amount) / (r.part!.amount + r.part!.vat), 0);
    const amount = taxOn(net, percent);
    return amount && amount !== parseEgp(this.withheld()) ? { percent: fmtPercent(percent), amount } : null;
  });
  /** What comes in, after the tax. */
  protected readonly money = computed(() => this.total() - (parseEgp(this.withheld()) ?? 0) || (this.total() ? 0 : -1));
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;
  protected line = (p: Parameters<typeof partLine>[1]) => partLine(this.b, p);

  private started = false;
  private ticked = false;
  constructor() {
    if (!this.b.canWrite()) void this.router.navigate(['/accounting/commissions']);
    effect(() => {
      const all = this.names();
      const want = this.from.get('developer');
      if (this.started || !all.length) return;
      this.started = true;
      const value = want === null ? (all.length === 1 ? all[0].value : '') : want.toLowerCase() || NONE;
      if (all.some((o) => o.value === value)) untracked(() => this.choose(value));
    });
    effect(() => {
      const row = this.owed.data()?.find((r) => r.part!.id === this.from.get('part'));
      if (this.ticked || !row) return;
      this.ticked = true;
      untracked(() => this.type(row.part!.id, fmtEgp(row.part!.left)));
    });
  }

  protected choose(value: string) {
    this.developer.set(value);
    this.covers.set({});
    this.payer.set((this.developers.data() ?? []).find((d) => d.developer?.toLowerCase() === value)?.developer ?? '');
  }
  protected tick(id: string, max: number) {
    this.type(id, this.covers()[id] === undefined ? fmtEgp(max) : '');
  }
  protected type(id: string, text: string) {
    const { [id]: _, ...rest } = this.covers();
    this.covers.set(text.trim() ? { ...rest, [id]: text } : rest);
  }

  private read(): ReceiptInput | string {
    const need = (k: string) => this.i.t(`fin.com.need.${k}`);
    const parts = [];
    for (const r of this.owed.data() ?? []) {
      const text = this.covers()[r.part!.id];
      if (text === undefined) continue;
      const amount = parseEgp(text);
      if (!amount) return need('amount');
      if (amount > r.part!.left) return this.i.t('fin.com.tooMuch', { left: fmtEgp(r.part!.left), unit: r.unit });
      parts.push({ id: r.part!.id, amount });
    }
    if (!parts.length) return need('none');
    if (this.payer().trim().length < 2) return `${this.i.t('fin.com.payer')}: ${this.i.t('fin.required')}`;
    if (!this.date()) return need('date');
    const withheld = this.withheld().trim() ? parseEgp(this.withheld()) : 0;
    if (withheld === null) return need('amount');
    const money = parts.reduce((n, p) => n + p.amount, 0) - withheld;
    if (money < 0) return need('tax');
    const base = { payer: this.payer().trim(), date: this.date(), withheld, parts, accountId: null };
    if (!money) return base;
    if (!this.cheque()) return this.into() ? { ...base, accountId: this.into() } : need('into');
    if (!this.number().trim()) return this.i.t('fin.chq.need.number');
    if (!this.bank().trim()) return this.i.t('fin.chq.need.bank');
    if (!this.chequeDate()) return this.i.t('fin.chq.need.due');
    return { ...base, cheque: { number: this.number().trim(), bank: this.bank().trim(), dueDate: this.chequeDate() } };
  }

  protected async save() {
    const input = this.read();
    if (typeof input === 'string') return this.error.set(input);
    this.busy.set(true);
    this.error.set('');
    try {
      await api.finance.receiveCommission(input);
      this.registry.invalidate(...COMMISSION_KEYS);
      this.flash.show(this.i.t('fin.com.recDone'));
      await this.router.navigate(['/accounting/commissions'], { replaceUrl: true });
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }
}
