import { ChangeDetectionStrategy, Component, inject, input, model } from '@angular/core';
import { fmtEgp, parseEgp, type AccountItem } from '@nova/shared';
import { Icon } from '../../ui/icons';
import { Books } from './books';

export interface AccountRow {
  key: number;
  account: string;
  amount: string;
  memo: string;
}
export interface AccountOption {
  id: string;
  code: string;
  label: string;
}
let nextKey = 0;
export const accountRow = (r: Partial<AccountRow> = {}): AccountRow => ({ account: '', amount: '', memo: '', ...r, key: nextKey++ });
export const rowsTotal = (rows: AccountRow[]) => rows.reduce((n, r) => n + (parseEgp(r.amount) ?? 0), 0);

/** Saved lines back into the form. */
export function toRows(b: Books, lines: Array<{ accountCode: string; accountNameEn: string; accountNameAr: string; amount: number; memo: string | null }>): AccountRow[] {
  return lines.map((l) => accountRow({ account: `${l.accountCode} ${b.i.locale === 'ar' ? l.accountNameAr : l.accountNameEn}`, amount: fmtEgp(l.amount), memo: l.memo ?? '' }));
}

/** The accounts a cost can go on. */
export const costOptions = (b: Books, accounts: AccountItem[]): AccountOption[] =>
  accounts.filter((a) => a.isLeaf && a.active && !a.moneyKind).map((a) => ({ id: a.id, code: a.code, label: `${a.code} ${b.name(a)}` }));

/** The rows as the server takes them, or what is wrong with them. Empty rows are dropped. */
export function readRows(b: Books, rows: AccountRow[], options: AccountOption[]): Array<{ accountId: string; amount: number; memo: string | null }> | string {
  const lines = [];
  for (const [n, r] of rows.entries()) {
    const typed = r.account.trim();
    if (!typed && !r.amount.trim() && !r.memo.trim()) continue;
    const acc = options.find((o) => o.label === typed || o.code === typed);
    if (!acc) return b.i.t('fin.lineAccount', { n: n + 1 });
    const amount = parseEgp(r.amount);
    if (!amount) return b.i.t('fin.lineSum', { n: n + 1 });
    lines.push({ accountId: acc.id, amount, memo: r.memo.trim() || null });
  }
  return lines.length ? lines : b.i.t('fin.noLines');
}

/** What an amount was spent on: one account, or several that share it. */
@Component({
  selector: 'nv-account-lines',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'block' },
  template: `
    <datalist id="fin-cost-accounts">
      @for (o of options(); track o.id) {
        <option [value]="o.label"></option>
      }
    </datalist>
    <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
      <legend class="p-0 text-[13px] font-medium">{{ legend() }}</legend>
      <p class="m-0 text-[13px] text-ink-muted">{{ hint() }}</p>
      @for (r of rows(); track r.key; let n = $index) {
        <div class="flex flex-wrap items-center gap-2 max-md:rounded-lg max-md:border max-md:border-line max-md:p-3">
          <input class="input flex-[2_1_220px]" list="fin-cost-accounts" autocomplete="off" [placeholder]="i.t('fin.pickAccount')" [attr.aria-label]="i.t('fin.account') + ' ' + (n + 1)" [value]="r.account" (input)="set(r.key, { account: val($event) })" (blur)="tidy(r.key)" />
          <input class="input w-36 text-end" dir="ltr" inputmode="decimal" [placeholder]="i.t('fin.amount')" [attr.aria-label]="i.t('fin.amount') + ' ' + (n + 1)" [value]="r.amount" (input)="set(r.key, { amount: val($event) })" (blur)="tidy(r.key)" />
          <input class="input min-w-0 flex-[1_1_120px]" maxlength="300" [placeholder]="i.t('fin.lineMemo')" [attr.aria-label]="i.t('fin.lineMemo') + ' ' + (n + 1)" [value]="r.memo" (input)="set(r.key, { memo: val($event) })" />
          @if (rows().length > 1) {
            <button type="button" class="grid h-10 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink-muted hover:bg-sunken" [attr.aria-label]="i.t('fin.removeLine', { n: n + 1 })" (click)="drop(r.key)"><nv-icon name="x" /></button>
          }
        </div>
      }
      <button type="button" class="link self-start py-2" (click)="add()">+ {{ i.t('fin.addLine') }}</button>
    </fieldset>
  `,
})
export class AccountLines {
  protected readonly i = inject(Books).i;
  readonly options = input.required<AccountOption[]>();
  readonly legend = input.required<string>();
  readonly hint = input.required<string>();
  readonly rows = model.required<AccountRow[]>();
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  protected set(key: number, patch: Partial<AccountRow>) {
    this.rows.update((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  /** Show the line the way it will be saved: 1250.5 → 1,250.50, and a typed code with its name. */
  protected tidy(key: number) {
    const r = this.rows().find((x) => x.key === key);
    if (!r) return;
    const acc = this.options().find((o) => o.code === r.account.trim());
    const n = parseEgp(r.amount);
    this.set(key, { account: acc?.label ?? r.account, amount: n ? fmtEgp(n) : r.amount });
  }
  protected add() {
    this.rows.update((rs) => [...rs, accountRow()]);
  }
  protected drop(key: number) {
    this.rows.update((rs) => rs.filter((r) => r.key !== key));
  }
}
