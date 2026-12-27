import type { SupplierHold } from './taxes';
import type { PaidShare } from './team-shares';
import type { PayMethod } from './payroll';
import { westernDigits } from './format';

/** The five roots of the tree. An account keeps its root's type for life. */
export const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/**
 * Accounts that hold money or a promise of money. Taking from one of them is "money going out", which the CEO approves.
 * Everything under a money account is a money account of the same kind.
 */
export const MONEY_KINDS = ['CASH', 'CHEQUES_IN', 'CHEQUES_OUT'] as const;
export type MoneyKind = (typeof MONEY_KINDS)[number];

/** Accounts Nova books to by itself. They stay open, with nothing under them. */
export const ACCOUNT_PURPOSES = ['SUPPLIERS', 'STAFF_CASH', 'DEVELOPERS', 'COMMISSION', 'TAX_WITHHELD', 'TEAM_OWED', 'TEAM_COST', 'VAT_OUT', 'VAT_IN', 'TAX_HELD', 'SALARIES', 'SALARIES_DUE', 'SALARY_TAX', 'INSURANCE', 'INSURANCE_COST', 'ADVANCES'] as const;
export type AccountPurpose = (typeof ACCOUNT_PURPOSES)[number];
/** Nova fills the accounts with a purpose by itself, except VAT to recover, typed as a line of what was bought, and salaries, typed until payroll is on. */
export const takesCosts = (purpose: AccountPurpose | null) => !purpose || purpose === 'VAT_IN' || purpose === 'SALARIES' || purpose === 'INSURANCE_COST';

/** NEW lasts only until its entry is posted. */
export const INVOICE_STATUSES = ['NEW', 'OPEN', 'VOID'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const ENTRY_STATUSES = ['DRAFT', 'POSTED'] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

export const ENTRY_SOURCES = ['MANUAL', 'OPENING', 'REVERSAL', 'PAYMENT', 'CHEQUE', 'INVOICE', 'SETTLEMENT', 'COMMISSION', 'RECEIPT', 'SHARE', 'VAT', 'PAYROLL'] as const;
export type EntrySource = (typeof ENTRY_SOURCES)[number];

/** PAYMENT pays someone; REVERSAL undoes an entry that brought money in, so money goes back out. */
export const PAYMENT_KINDS = ['PAYMENT', 'REVERSAL'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

/** PENDING waits for the CEO, APPROVED waits for the accountant to pay, PAID is in the books. */
export const PAYMENT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** IN: someone paid Nova with it. OUT: Nova gave it to someone. */
export const CHEQUE_DIRECTIONS = ['IN', 'OUT'] as const;
export type ChequeDirection = (typeof CHEQUE_DIRECTIONS)[number];

/** NEW lasts only until the first entry is posted. PASSED: a received cheque handed on to pay someone else. */
export const CHEQUE_STATUSES = ['NEW', 'WAITING', 'CLEARED', 'BOUNCED', 'PASSED', 'CANCELLED'] as const;
export type ChequeStatus = (typeof CHEQUE_STATUSES)[number];

/** What an entry did to its cheque. */
export const CHEQUE_STEPS = ['TAKE', 'GIVE', 'PASS', 'CLEAR', 'BOUNCE', 'UNDO'] as const;
export type ChequeStep = (typeof CHEQUE_STEPS)[number];

export const FINANCE_EVENT_TYPES = [
  'BOOKS_STARTED',
  'PAYROLL_SET',
  'START_CHANGED',
  'ACCOUNT_ADDED',
  'ACCOUNT_CHANGED',
  'ACCOUNT_CLOSED',
  'ACCOUNT_REOPENED',
  'ACCOUNT_DELETED',
  'ENTRY_POSTED',
  'ENTRY_REVERSED',
  'MONTH_LOCKED',
  'MONTH_REOPENED',
  'APPROVER_SET',
  'APPROVAL_HANDED',
  'APPROVAL_TAKEN_BACK',
  'BANK_CHECKED',
  'BANK_REOPENED',
  'SUPPLIER_ADDED',
  'SUPPLIER_CHANGED',
  'INVOICE_SETTLED',
  'INVOICE_UNSETTLED',
  'REGULAR_ADDED',
  'REGULAR_CHANGED',
  'REGULAR_SKIPPED',
  'REGULAR_STOPPED',
  'TERMS_SET',
  'TERMS_REMOVED',
  'COMMISSION_SET',
  'COMMISSION_LATER',
  'TAX_SET',
  'RATE_SET',
  'RATE_PROPOSED',
  'RATE_REJECTED',
] as const;
export type FinanceEventType = (typeof FINANCE_EVENT_TYPES)[number];

/** Why the books refused something. The web shows its own words for each, in the reader's language. */
export const FINANCE_ERRORS = [
  'NOT_STARTED',
  'ALREADY_USED',
  'LINES',
  'BALANCE',
  'LOCKED',
  'BEFORE_START',
  'FUTURE',
  'OPENING_DATE',
  'OPENING_TWICE',
  'NEEDS_APPROVAL',
  'CLOSED_ACCOUNT',
  'NOT_LEAF',
  'POSTED',
  'REVERSED',
  'REVERSAL',
  'USED_PARENT',
  'HAS_CHILDREN',
  'IN_USE',
  'HAS_BALANCE',
  'CODE_TAKEN',
  'CODE_PARENT',
  'ROOT',
  'MONTH_ORDER',
  'MONTH_OPEN',
  'MONTH_DRAFTS',
  'NOT_APPROVER',
  'APPROVER_PERSON',
  'HANDOVER_DATES',
  'HANDOVER_EXISTS',
  'PAYMENT_CHANGED',
  'PAYMENT_STATE',
  'PAYMENT_ACCOUNT',
  'PAYMENT_LINES',
  'PAID_BEFORE',
  'PAID_FUTURE',
  'ALREADY_ASKED',
  'NOT_MONEY_OUT',
  'NEEDS_CHEQUE',
  'CHEQUE_STATE',
  'CHEQUE_DATE',
  'CHEQUE_TAKEN',
  'CHEQUE_PASSING',
  'CHEQUE_AMOUNT',
  'CHEQUE_ACCOUNT',
  'CHEQUE_DETAILS',
  'CHEQUE_OPENING',
  'BANK_DONE',
  'BANK_SUM',
  'BANK_CHANGED',
  'BANK_CLOSING',
  'BANK_GAP',
  'SYSTEM_ACCOUNT',
  'SUPPLIER_TAKEN',
  'SUPPLIER_TAX_TAKEN',
  'SUPPLIER_CLOSED',
  'INVOICE_TAKEN',
  'INVOICE_TAX_TAKEN',
  'INVOICE_SIMILAR',
  'INVOICE_LINES',
  'INVOICE_PAID',
  'INVOICE_OVERPAID',
  'INVOICE_STATE',
  'INVOICE_OPENING',
  'STAFF_ACCOUNT',
  'STAFF_CASH_OVER',
  'STAFF_CASH_SETTLED',
  'STAFF_CASH_DATE',
  'REGULAR_DONE',
  'COMMISSION_STATE',
  'COMMISSION_NOT_REACHED',
  'COMMISSION_PAID',
  'COMMISSION_OVER',
  'COMMISSION_PARTS',
  'COMMISSION_SHARED',
  'COMMISSION_VAT',
  'VAT_STATE',
  'TAX_HELD',
  'SHARE_NOT_SET',
  'SHARE_STATE',
  'SHARE_OVER',
  'SHARE_PAID',
  'PAYOUT_OVER',
  'TEAM_ACCOUNT',
  'OWN_PAYOUT',
  'STAFF_PERSON',
  'STAFF_CASH_OWN',
  'PAYROLL_STATE',
  'PAYROLL_PAID',
  'PAYROLL_PAYS',
  'PAYROLL_ACCOUNT',
  'ADVANCE_ACCOUNT',
  'ADVANCE_STATE',
  'ADVANCE_REPAID',
] as const;
export type FinanceError = (typeof FINANCE_ERRORS)[number];

/** All amounts in the books are whole piasters (100 to the pound), so sums are exact. */
export interface BooksItem {
  /** First month of the books, YYYY-MM. */
  startMonth: string;
  /** Opening balances are dated the day before the first month. */
  openingDate: string;
  /** Last day of the last locked month; nothing can be posted up to and including it. */
  lockedThrough: string | null;
  /** The opening entry in force (draft or posted), if there is one. */
  openingEntryId: string | null;
  /** The start can move until the first entry is posted. */
  canChangeStart: boolean;
}

export interface AccountItem {
  id: string;
  parentId: string | null;
  code: string;
  nameEn: string;
  nameAr: string;
  type: AccountType;
  /** Only a leaf takes entries; a group adds up what is under it. */
  isLeaf: boolean;
  moneyKind: MoneyKind | null;
  active: boolean;
  /** Has entries or drafts, so it can't become a group or be deleted. */
  used: boolean;
  /** Nova books to it by itself. */
  purpose: AccountPurpose | null;
  /** Debit less credit, in piasters. A group holds the total of everything under it. */
  balance: number;
}

export interface AccountInput {
  parentId: string;
  /** Left out: the next free code under the parent. */
  code?: string;
  nameEn: string;
  nameAr: string;
  isLeaf: boolean;
}

export interface EntryLineItem {
  id: string;
  accountId: string;
  accountCode: string;
  accountNameEn: string;
  accountNameAr: string;
  /** Debit positive, credit negative, in piasters. */
  amount: number;
  memo: string | null;
}

export interface EntryItem {
  id: string;
  /** Given when posted, with no gaps. */
  number: number | null;
  date: string;
  memo: string;
  status: EntryStatus;
  source: EntrySource;
  /** Total of the debit side, in piasters. */
  total: number;
  createdByName: string;
  createdAt: string;
  postedByName: string | null;
  postedAt: string | null;
  /** This entry undoes that one. */
  reverses: { id: string; number: number } | null;
  /** That entry undoes this one. */
  reversedBy: { id: string; number: number } | null;
  /** The approved payment behind this entry. */
  payment: { id: string; number: number } | null;
  /** The cheque this entry is about. It is undone from the cheque's page. */
  chequeId: string | null;
  /** The supplier invoice this entry books. Undoing the entry voids it. */
  invoiceId: string | null;
  /** The deal whose commission this entry records. */
  commissionDealId: string | null;
  /** The staff cash this entry settles, by its payment. */
  settlesId: string | null;
  /** The month of salaries it books, YYYY-MM. */
  payrollMonth: string | null;
}

export interface EntryDetail extends EntryItem {
  lines: EntryLineItem[];
}

export interface EntryInput {
  date: string;
  memo: string;
  /** The opening balances: dated the day before the first month, once. */
  opening?: boolean;
  lines: Array<{ accountId: string; amount: number; memo?: string | null }>;
}

export interface StatementRow {
  entryId: string;
  number: number;
  date: string;
  memo: string;
  amount: number;
  /** The account's balance after this row. */
  balance: number;
}

export interface AccountStatement {
  account: Pick<AccountItem, 'id' | 'code' | 'nameEn' | 'nameAr' | 'type'>;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
  rows: StatementRow[];
  page: number;
  pages: number;
}

export interface TrialBalanceRow {
  accountId: string;
  parentId: string | null;
  code: string;
  nameEn: string;
  nameAr: string;
  isLeaf: boolean;
  depth: number;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

export interface TrialBalance {
  from: string;
  to: string;
  rows: TrialBalanceRow[];
  /** Leaf totals: debit equals credit, and opening and closing add up to 0. */
  totals: { opening: number; debit: number; credit: number; closing: number };
}

export interface ReportRow {
  accountId: string;
  code: string;
  nameEn: string;
  nameAr: string;
  isLeaf: boolean;
  /** 0 for a group right under one of the five main ones. */
  depth: number;
  amount: number;
  before: number;
}
export interface ReportPart {
  rows: ReportRow[];
  amount: number;
  before: number;
}
export interface ReportSum {
  amount: number;
  before: number;
}

/** What the company earned and spent in a period. Costs are positive numbers. */
export interface ProfitLoss {
  revenue: ReportPart;
  /** Group 51, what each sale itself cost. */
  sales: ReportPart;
  /** What is left of revenue after the cost of sales. */
  gross: ReportSum;
  costs: ReportPart;
  profit: ReportSum;
}

/** What the company owns and owes at the end of a month. What it owes is a positive number. */
export interface BalanceSheet {
  assets: ReportPart;
  liabilities: ReportPart;
  equity: ReportPart;
  /** Profit not moved to Retained earnings by an entry, so the two sides match without closing the year by hand. */
  profit: ReportSum;
  /** Liabilities, equity and profit together. Always the same as the assets. */
  claims: ReportSum;
}

type Amounts = (r: TrialBalanceRow) => ReportSum;
/** The accounts under a code, with what they add up to. The five main groups keep their codes, and every code starts with its group's. */
function reportPart(t: TrialBalance, amounts: Amounts, belongs: (code: string) => boolean): ReportPart {
  const all = t.rows.filter((r) => r.parentId && belongs(r.code)).map((r) => ({ accountId: r.accountId, code: r.code, nameEn: r.nameEn, nameAr: r.nameAr, isLeaf: r.isLeaf, depth: r.depth - 1, ...amounts(r) }));
  const sum = (k: keyof ReportSum) => all.reduce((n, r) => (r.isLeaf ? n + r[k] : n), 0);
  return { rows: all.filter((r) => r.amount || r.before), amount: sum('amount'), before: sum('before') };
}
const COST_OF_SALES = '51';

/** The profit and loss of a period, beside an earlier one when it is given. */
export function profitLoss(now: TrialBalance, earlier?: TrialBalance | null): ProfitLoss {
  const was = new Map((earlier?.rows ?? []).map((r) => [r.accountId, r.debit - r.credit]));
  const side =
    (sign: 1 | -1): Amounts =>
    (r) => ({ amount: sign * (r.debit - r.credit) || 0, before: sign * (was.get(r.accountId) ?? 0) || 0 });
  const revenue = reportPart(now, side(-1), (c) => c.startsWith('4'));
  const sales = reportPart(now, side(1), (c) => c.startsWith(COST_OF_SALES));
  const costs = reportPart(now, side(1), (c) => c.startsWith('5') && !c.startsWith(COST_OF_SALES));
  const gross = { amount: revenue.amount - sales.amount, before: revenue.before - sales.before };
  return { revenue, sales, gross, costs, profit: { amount: gross.amount - costs.amount, before: gross.before - costs.before } };
}

/** The balance sheet at the end of the trial balance's last month, beside where its first month started. */
export function balanceSheet(t: TrialBalance): BalanceSheet {
  const side =
    (sign: 1 | -1): Amounts =>
    (r) => ({ amount: sign * r.closing || 0, before: sign * r.opening || 0 });
  const assets = reportPart(t, side(1), (c) => c.startsWith('1'));
  const liabilities = reportPart(t, side(-1), (c) => c.startsWith('2'));
  const equity = reportPart(t, side(-1), (c) => c.startsWith('3'));
  const { amount, before } = reportPart(t, side(-1), (c) => c.startsWith('4') || c.startsWith('5'));
  return { assets, liabilities, equity, profit: { amount, before }, claims: { amount: liabilities.amount + equity.amount + amount, before: liabilities.before + equity.before + before } };
}

export interface MonthItem {
  month: string;
  status: 'OPEN' | 'LOCKED';
  entries: number;
  drafts: number;
  /** This is the next month to lock, and it has ended. */
  canLock: boolean;
  /** This is the last locked month. */
  canReopen: boolean;
}

export interface FinanceEventItem {
  id: string;
  type: FinanceEventType;
  actorName: string;
  at: string;
  data: Record<string, string | number | boolean | null>;
}

export interface PaymentItem {
  id: string;
  number: number;
  kind: PaymentKind;
  status: PaymentStatus;
  /** Goes up with every change; an approval counts only for the version the approver saw. */
  version: number;
  payee: string;
  memo: string;
  /** Piasters leaving the company. */
  amount: number;
  /** The money left before it was approved: a bank charge, or a past payment. */
  alreadyPaid: boolean;
  dueDate: string | null;
  moneyAccount: { id: string; code: string; nameEn: string; nameAr: string } | null;
  preparedByName: string;
  createdAt: string;
  paidOn: string | null;
  reference: string | null;
  /** Paid by cheque: one Nova writes (bank is Nova's account), or a received one passed on. */
  cheque: PaymentCheque | null;
  /** The last decision, if any. It may be about an earlier version. */
  decision: PaymentDecision | null;
  /** Pays someone's share of commission at a percentage that isn't the usual one of their role. */
  unusual: boolean;
}

export interface PaymentCheque {
  number: string;
  /** The account Nova's own cheque draws on. Null for one passed on. */
  bankAccount: AccountName | null;
  /** The received cheque passed on. */
  passes: { id: string; bank: string; party: string; dueDate: string } | null;
  /** Nova's cheque once handed over. */
  chequeId: string | null;
}

export interface AccountName {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
}

export interface PaymentDecision {
  decision: 'APPROVED' | 'REJECTED';
  byName: string;
  /** Set when a stand-in decided: who they stood in for. */
  forName: string | null;
  reason: string | null;
  at: string;
  version: number;
}

export interface SupplierInput {
  name: string;
  /** Nine digits. No two suppliers share one. */
  taxNumber?: string | null;
  phone?: string | null;
}

export interface SupplierItem {
  id: string;
  name: string;
  taxNumber: string | null;
  phone: string | null;
  active: boolean;
  /** What the company owes them now. Below zero when it has paid ahead. */
  owed: number;
  /** Of the unpaid invoices, what is past its due date. */
  overdue: number;
}

/** Cash someone on the team holds until they bring receipts or give it back. It starts as an approved payment. */
export interface StaffCashItem {
  paymentId: string;
  number: number;
  name: string;
  memo: string;
  givenOn: string;
  settleBy: string;
  amount: number;
  /** Not settled yet. */
  left: number;
  /** Whether the reader may settle it: never the person who holds it. */
  canSettle: boolean;
  late: boolean;
  remind: { at: string; reason: string } | null;
}

export interface StaffCashDetail extends StaffCashItem {
  settlements: Array<{ entry: { id: string; number: number }; date: string; spent: number; returned: number; byName: string; undone: boolean }>;
}

export interface StaffCashSummary {
  open: number;
  left: number;
  late: number;
  /** The balance of Staff cash to settle in the tree. */
  books: number;
}

export interface StaffSettleInput {
  date: string;
  /** What it was spent on, from the receipts. */
  lines: Array<{ accountId: string; amount: number; memo?: string | null }>;
  /** Cash given back, and the cash or bank account it went into. */
  returned?: { amount: number; accountId: string } | null;
}

/** How often a regular payment comes round, in months. */
export const REGULAR_EVERY = [1, 2, 3, 6, 12] as const;
export type RegularEvery = (typeof REGULAR_EVERY)[number];
/** The accountant hears about a regular payment this many days before its date. */
export const REGULAR_AHEAD_DAYS = 5;

export interface RegularInput {
  payee: string;
  memo: string;
  moneyAccountId: string;
  every: RegularEvery;
  nextDue: string;
  lines: Array<{ accountId: string; amount: number; memo?: string | null }>;
}

/** Rent, internet, software: saved once, prepared again every time it comes round. Each one is still approved. */
export interface RegularItem {
  id: string;
  payee: string;
  memo: string;
  amount: number;
  every: RegularEvery;
  nextDue: string;
  active: boolean;
  /** Its date is near or past, so it should be prepared now. */
  due: boolean;
  late: boolean;
  /** The newest payment prepared from it. */
  last: { id: string; number: number; status: PaymentStatus; due: string } | null;
}

export interface RegularDetail extends RegularItem {
  moneyAccountId: string;
  lines: Array<{ accountId: string; accountCode: string; accountNameEn: string; accountNameAr: string; amount: number; memo: string | null }>;
}

/** Unpaid invoices by how late they are, in piasters. */
export interface InvoiceAges {
  notDue: number;
  days30: number;
  days60: number;
  days90: number;
  older: number;
}

export interface SupplierSummary {
  ages: InvoiceAges;
  /** The balance of Owed to suppliers in the tree. */
  books: number;
  /** What the suppliers' own accounts add up to. */
  suppliers: number;
}

export interface SupplierDetail extends SupplierItem {
  ages: InvoiceAges;
  /** Paid, but not used on an invoice yet. */
  ahead: Array<{ paymentId: string; number: number; paidOn: string; left: number }>;
}

/** What moved a supplier's balance: up when the company owes more. */
export interface SupplierRow {
  id: string;
  date: string;
  memo: string;
  amount: number;
  balance: number;
  entry: { id: string; number: number };
  invoiceId: string | null;
}

export interface SupplierStatement {
  opening: number;
  closing: number;
  /** Oldest first, up to 1,000. */
  rows: SupplierRow[];
}

export interface InvoiceItem {
  id: string;
  /** The company's own running number. */
  number: number;
  /** The number the supplier printed on it. */
  supplierNumber: string;
  supplier: { id: string; name: string };
  status: InvoiceStatus;
  date: string;
  dueDate: string;
  memo: string;
  amount: number;
  /** The part of the amount that is VAT. */
  vat: number;
  paid: number;
  /** In payments that wait for approval, or are approved and not paid yet. */
  pending: number;
  /** Not paid, and in no payment. */
  left: number;
  overdue: boolean;
  opening: boolean;
}

export interface InvoiceDetail extends InvoiceItem {
  /** Its ID at the Tax Authority, when it is an e-invoice. */
  taxId: string | null;
  createdByName: string;
  createdAt: string;
  lines: PaymentDetail['lines'];
  entry: { id: string; number: number; date: string } | null;
  /** The entry that undid it. */
  voidedBy: { id: string; number: number } | null;
  payments: Array<{ id: string; number: number; status: PaymentStatus; paidOn: string | null; amount: number }>;
  /** Money already paid ahead to this supplier, which can be used here. */
  ahead: SupplierDetail['ahead'];
}

export interface InvoiceInput {
  supplierId: string;
  supplierNumber: string;
  date: string;
  dueDate: string;
  memo: string;
  taxId?: string | null;
  /** Owed from before the books started, so the opening balances already count it. It has an amount and no lines. */
  opening?: boolean;
  amount?: number;
  lines: Array<{ accountId: string; amount: number; memo?: string | null }>;
  /** Save it although one like it is already here. */
  sure?: boolean;
}

export type InvoiceFilter = 'UNPAID' | 'OVERDUE' | 'PAID' | 'VOID';
export const INVOICE_FILTERS = ['UNPAID', 'OVERDUE', 'PAID', 'VOID'] as const satisfies readonly InvoiceFilter[];

/**
 * An invoice number without typing differences: "INV 145", "inv-145" and "INV ١٤٥" are the same number.
 * Two numbers next to each other stay apart, so 145/2027 is not 1452027.
 */
export function invoiceKey(text: string): string {
  return westernDigits(text)
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/(\d) (?=\d)/g, '$1/')
    .replace(/ /g, '');
}

/** What is left of a key without its letters and leading zeros: 0145, 145 and INV145 look alike. */
export function invoiceLike(key: string): string {
  const digits = key.match(/\d+/g)?.map((d) => d.replace(/^0+(?=\d)/, ''));
  return digits?.join('/') ?? key;
}

/** A supplier's name without typing differences, to catch the same one added twice. */
export function supplierKey(name: string): string {
  return westernDigits(name)
    .normalize('NFKD')
    .replace(/\p{M}|ـ/gu, '')
    .toUpperCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export interface PaymentDetail extends PaymentItem {
  /** Staff cash: when it should be settled. */
  settleBy: string | null;
  /** Staff cash: the employee who takes it. */
  staffEmployeeId: string | null;
  /** The turn of a regular payment it pays. */
  regular: { id: string; due: string } | null;
  supplier: { id: string; name: string } | null;
  /** The supplier invoices it pays, and how much of each. */
  invoices: Array<{ id: string; number: number; supplierNumber: string; date: string; total: number; amount: number }>;
  /** Tax held back from the supplier: the invoices are settled in full, and `amount` is what they get. */
  held: SupplierHold | null;
  /** Someone of the sales team, and the shares of commission it pays them. */
  team: { id: string; name: string; shares: PaidShare[] } | null;
  /** The payroll it pays, by bank or in cash. */
  payroll: { month: string; method: PayMethod } | null;
  lines: Array<{ accountId: string; accountCode: string; accountNameEn: string; accountNameAr: string; amount: number; memo: string | null }>;
  decisions: PaymentDecision[];
  entry: { id: string; number: number } | null;
  /** The entry a REVERSAL undoes. */
  reverses: { id: string; number: number } | null;
}

export interface PaymentInput {
  payee: string;
  memo: string;
  /** The cash or bank account it leaves, or that Nova's cheque draws on. Null when a received cheque is passed on. */
  moneyAccountId: string | null;
  /** Pay with a cheque Nova writes, dated dueDate. */
  chequeNumber?: string | null;
  /** Pay by passing on this received cheque. */
  passChequeId?: string | null;
  alreadyPaid: boolean;
  dueDate?: string | null;
  /** Pays a supplier: these invoices, and an amount ahead of any invoice. The payee and the lines then come from here. */
  supplier?: { id: string; invoices: Array<{ id: string; amount: number }>; ahead: number; held?: SupplierHold | null } | null;
  /** Hands an advance that HR agreed to over to an employee. The payee, the amount and the lines come from it. */
  advanceId?: string | null;
  /** One turn of a regular payment: its date moves on once this is prepared. */
  regular?: { id: string; due: string } | null;
  /** Cash handed to someone to spend for the company and settle by a date. Where the company keeps employee files, it is one of them. */
  staff?: { amount: number; settleBy: string; employeeId?: string | null } | null;
  /** Pays someone of the sales team these shares of commission. The payee and the lines then come from here. */
  team?: { id: string; shares: Array<{ id: string; amount: number }> } | null;
  lines: Array<{ accountId: string; amount: number; memo?: string | null }>;
}

export interface ChequeItem {
  id: string;
  direction: ChequeDirection;
  status: ChequeStatus;
  number: string;
  /** The bank printed on it. For Nova's own cheques, the account it draws on is in bankAccount. */
  bank: string;
  /** Who gave it, or who got it. */
  party: string;
  amount: number;
  dueDate: string;
  /** Waiting, and its date has come. */
  due: boolean;
  /** The date of the last step. */
  since: string;
  remind: { at: string; reason: string } | null;
  /** The account Nova's cheque draws on, or a received one cleared into. */
  bankAccount: AccountName | null;
}

export interface ChequeDetail extends ChequeItem {
  /** The account a received cheque settles. */
  fromAccount: AccountName | null;
  /** It was already held when the books started. */
  opening: boolean;
  payment: { id: string; number: number } | null;
  steps: Array<{ entryId: string; number: number; step: ChequeStep; date: string; memo: string; byName: string }>;
  /** The last step can be taken back. */
  canUndo: boolean;
}

export interface ChequeInput {
  /** Always IN, unless it was already given when the books started. */
  direction: ChequeDirection;
  opening: boolean;
  number: string;
  bank: string;
  party: string;
  amount: number;
  dueDate: string;
  /** The day it was received. Left out for an opening one. */
  date?: string | null;
  /** IN: what it settles, such as Owed by developers. OUT: what comes back if it bounces, such as Owed to suppliers. */
  fromAccountId: string;
  /** OUT only: the account it draws on. */
  bankAccountId?: string | null;
}

/** Waiting cheques: how many and how much, and how many are due. */
export type ChequeSummary = Record<ChequeDirection, { waiting: number; amount: number; due: number }>;

/** One cash or bank account at the end of a month: the books against the bank statement, or the cash counted. */
export interface BankCheck {
  account: AccountName;
  cashBox: boolean;
  /** Nova's balance at the end of the month. */
  books: number;
  /** The balance on the statement, or the cash counted. */
  closing: number | null;
  /** In the books, not on the statement yet. */
  booksOnly: { count: number; total: number };
  /** On the statement, not in the books. */
  bankOnly: { count: number; total: number };
  /** What the lines above don't explain. Null until there is a closing balance. */
  gap: number | null;
  done: { byName: string; at: string } | null;
}

export interface BankLineItem {
  /** Of the bank line, or of the line in the books. */
  id: string;
  date: string;
  description: string;
  /** Money in positive, money out negative. */
  amount: number;
  /** The entry behind a line in the books. */
  entry: { id: string; number: number } | null;
  /** Matched only after this month ended, on this date. */
  settledOn: string | null;
}

export interface BankMatchItem {
  id: string;
  bank: BankLineItem[];
  books: BankLineItem[];
}

export interface BankDetail extends BankCheck {
  month: string;
  /** Up to 500 of each. The counts in BankCheck are complete. */
  booksOnlyLines: BankLineItem[];
  bankOnlyLines: BankLineItem[];
  /** Matches settled in this month, newest first. */
  matches: BankMatchItem[];
}

export interface BankRow {
  date: string;
  description: string;
  amount: number;
}

/** What the CEO sees about a month. */
export interface MonthSummary {
  month: string;
  /** Money in and out of cash and banks. Transfers between them, and entries undone in the same month, are left out. */
  moneyIn: number;
  moneyOut: number;
  balance: number;
  banks: Array<BankCheck & { bankOnlyLines: BankLineItem[]; booksOnlyLines: BankLineItem[] }>;
  /** Payments a stand-in approved. */
  standIns: Array<{ paymentId: string; number: number; payee: string; amount: number; byName: string; forName: string; at: string }>;
  reversals: Array<{ entryId: string; number: number; undoes: number; memo: string; amount: number; byName: string }>;
  reopened: Array<{ month: string; reason: string; byName: string; at: string }>;
  newAccounts: Array<{ code: string; nameEn: string; nameAr: string; byName: string; at: string }>;
  bounced: Array<{ id: string; number: string; party: string; direction: ChequeDirection; amount: number; date: string }>;
  /** Cheques waiting now. */
  cheques: ChequeSummary;
  /** Staff cash not settled now. */
  staffCash: StaffCashSummary;
}

export interface ApproverPerson {
  id: string;
  name: string;
}

/** Who approves money going out. It is one named person, not a role. */
export interface ApproverState {
  approver: ApproverPerson | null;
  /** Someone standing in for set dates: now, or still to come. */
  handover: { id: string; to: ApproverPerson; from: string; until: string; active: boolean } | null;
  /** The reader may approve payments today. */
  canApprove: boolean;
  /** The reader is the approver, so may hand it over. */
  canHandOver: boolean;
  /** Nobody valid is set, and the reader is a CEO who may choose. */
  canChoose: boolean;
  /** Who it can go to. Empty for readers who can't choose or hand over. */
  candidates: ApproverPerson[];
  /** Payments waiting for a decision. */
  pending: number;
}

/** Largest amount on one line: 100 billion pounds, well inside what a JavaScript number holds exactly. */
export const MAX_PIASTERS = 10_000_000_000_000;

/** "1,250.5" → 125050 piasters. Null when it isn't an amount with at most two decimals. Never goes through a float. */
export function parseEgp(text: string): number | null {
  const s = westernDigits(text).replace(/٫/g, '.').replace(/[,٬\s]/g, '');
  const m = /^(\d{1,12})(?:\.(\d{0,2}))?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return n <= MAX_PIASTERS ? n : null;
}

/** 125050 → "1,250.50". Accounting shows every piaster, unlike fmtMoney. */
export function fmtEgp(piasters: number): string {
  const abs = Math.abs(piasters);
  const whole = new Intl.NumberFormat('en-US').format(Math.floor(abs / 100));
  return `${piasters < 0 ? '-' : ''}${whole}.${String(abs % 100).padStart(2, '0')}`;
}

/** The side a balance normally sits on: what Nova owns and spends is debit, everything else credit. */
export function naturalBalance(type: AccountType, balance: number): number {
  return type === 'ASSET' || type === 'EXPENSE' || balance === 0 ? balance : -balance;
}

/** The next date of something due on this day of the month. The 31st becomes the last day of a shorter month, then the 31st again. */
export function nextDue(due: string, every: number, dayOfMonth: number): string {
  const month = addMonths(due.slice(0, 7), every);
  const last = Number(monthEnd(month).slice(8));
  return `${month}-${String(Math.min(dayOfMonth, last)).padStart(2, '0')}`;
}

/** 'YYYY-MM' moved by n months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

/** Last day of a month: '2027-02' → '2027-02-28'. */
export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

type StarterAccount = { code: string; en: string; ar: string; money?: MoneyKind; cashBox?: boolean; purpose?: AccountPurpose };
const g = (code: string, en: string, ar: string, money?: MoneyKind, cashBox?: boolean): StarterAccount => ({ code, en, ar, money, cashBox });

/**
 * The tree a brokerage starts with. A code's parent is the longest other code it starts with; the first digit is the type.
 * An account with nothing under it takes entries.
 */
export const STARTER_TREE: StarterAccount[] = [
  g('1', 'Assets', 'الأصول'),
  g('11', 'Cash and banks', 'النقدية والبنوك', 'CASH'),
  g('1101', 'Cash box', 'الخزينة', 'CASH', true),
  g('1102', 'Main bank account', 'البنك - الحساب الرئيسي', 'CASH'),
  g('12', 'Owed to the company', 'مستحقات للشركة'),
  { ...g('1201', 'Owed by developers', 'المطورون - عمولات مستحقة'), purpose: 'DEVELOPERS' },
  { ...g('1202', 'Staff advances', 'سلف العاملين'), purpose: 'ADVANCES' },
  { ...g('1203', 'VAT to recover', 'ضريبة القيمة المضافة على المشتريات'), purpose: 'VAT_IN' },
  { ...g('1204', 'Tax withheld from the company', 'ضريبة خصم وتحصيل لصالح الشركة'), purpose: 'TAX_WITHHELD' },
  g('1205', 'Cheques received', 'شيكات تحت التحصيل', 'CHEQUES_IN'),
  { ...g('1206', 'Staff cash to settle', 'عهد العاملين'), purpose: 'STAFF_CASH' },
  g('13', 'Paid ahead', 'مدفوعات مقدمة'),
  g('1301', 'Prepaid rent', 'إيجار مدفوع مقدمًا'),
  g('1302', 'Deposits paid', 'تأمينات لدى الغير'),
  g('15', 'Fixed assets', 'الأصول الثابتة'),
  g('1501', 'Furniture', 'أثاث وتجهيزات'),
  g('1502', 'Computers', 'أجهزة كمبيوتر'),
  g('1590', 'Accumulated depreciation', 'مجمع الإهلاك'),
  g('2', 'Liabilities', 'الالتزامات'),
  g('21', 'Owed by the company', 'مستحقات على الشركة'),
  { ...g('2101', 'Owed to suppliers', 'الموردون'), purpose: 'SUPPLIERS' },
  { ...g('2102', 'Owed to the sales team', 'عمولات مستحقة لفريق المبيعات'), purpose: 'TEAM_OWED' },
  { ...g('2103', 'Salaries due', 'رواتب مستحقة'), purpose: 'SALARIES_DUE' },
  g('2104', 'Client money held', 'أمانات العملاء'),
  g('2105', 'Cheques given', 'أوراق دفع', 'CHEQUES_OUT'),
  g('22', 'Taxes and insurance', 'الضرائب والتأمينات'),
  { ...g('2201', 'VAT to pay', 'ضريبة القيمة المضافة على المبيعات'), purpose: 'VAT_OUT' },
  { ...g('2202', 'Withholding to pay', 'ضريبة خصم وإضافة مستحقة'), purpose: 'TAX_HELD' },
  { ...g('2203', 'Salary tax', 'ضريبة كسب العمل'), purpose: 'SALARY_TAX' },
  { ...g('2204', 'Social insurance', 'التأمينات الاجتماعية'), purpose: 'INSURANCE' },
  g('2205', 'Income tax', 'ضريبة الدخل'),
  g('3', 'Equity', 'حقوق الملكية'),
  g('31', 'Owners', 'الملاك'),
  g('3101', 'Capital', 'رأس المال'),
  g('3102', "Partners' current account", 'جاري الشركاء'),
  g('3103', 'Retained earnings', 'أرباح مرحلة'),
  g('4', 'Revenue', 'الإيرادات'),
  g('41', 'Commission', 'العمولات'),
  { ...g('4101', 'Commission from developers', 'عمولات من المطورين'), purpose: 'COMMISSION' },
  g('4102', 'Resale commission', 'عمولات إعادة البيع'),
  g('49', 'Other income', 'إيرادات أخرى'),
  g('4901', 'Other income', 'إيرادات متنوعة'),
  g('5', 'Expenses', 'المصروفات'),
  g('51', 'Cost of sales', 'تكلفة المبيعات'),
  { ...g('5101', 'Sales team commission', 'عمولات فريق المبيعات'), purpose: 'TEAM_COST' },
  g('5102', 'Outside brokers', 'وسطاء خارجيون'),
  g('52', 'Marketing', 'التسويق'),
  g('5201', 'Facebook ads', 'إعلانات فيسبوك'),
  g('5202', 'Google ads', 'إعلانات جوجل'),
  g('5203', 'Events', 'معارض وفعاليات'),
  g('5204', 'Printing and billboards', 'مطبوعات ولوحات إعلانية'),
  g('53', 'Staff', 'العاملون'),
  { ...g('5301', 'Salaries', 'الرواتب'), purpose: 'SALARIES' },
  { ...g('5302', 'Social insurance, company share', 'التأمينات - حصة الشركة'), purpose: 'INSURANCE_COST' },
  g('54', 'Office', 'المكتب'),
  g('5401', 'Rent', 'الإيجار'),
  g('5402', 'Utilities and internet', 'المرافق والإنترنت'),
  g('5403', 'Software', 'البرامج والاشتراكات'),
  g('5404', 'Transport', 'الانتقالات'),
  g('5405', 'Maintenance', 'الصيانة'),
  g('55', 'Other costs', 'مصروفات أخرى'),
  g('5501', 'Bank charges', 'مصاريف بنكية'),
  g('5502', 'Legal and accounting fees', 'أتعاب قانونية ومحاسبية'),
  g('5503', 'Depreciation', 'الإهلاك'),
];
