import { ConflictException } from '@nestjs/common';
import { FINANCE_ERRORS, type FinanceError } from '@nova/shared';

/** The words for API callers. The web shows its own, by code, in the reader's language. */
const MESSAGES: Record<FinanceError, string> = {
  NOT_STARTED: 'The books are not set up yet',
  ALREADY_USED: 'The start month can no longer change: entries are already posted',
  LINES: 'An entry needs at least two lines',
  BALANCE: 'Debits and credits must be equal',
  LOCKED: 'This month is locked',
  BEFORE_START: 'This date is before the books start',
  FUTURE: 'The date is too far ahead: use one up to the end of this month',
  OPENING_DATE: 'Opening balances are dated the day before the books start',
  OPENING_TWICE: 'Opening balances are already in. Reverse them first',
  NEEDS_APPROVAL: 'This takes money out, which needs the CEO’s approval first',
  CLOSED_ACCOUNT: 'One of the accounts is closed',
  NOT_LEAF: 'Entries go on accounts with nothing under them',
  POSTED: 'A posted entry can’t change. Reverse it instead',
  REVERSED: 'This entry was already reversed',
  REVERSAL: 'A reversal undoes one posted entry exactly, on its date or later',
  USED_PARENT: 'This account already has entries, so nothing can go under it',
  HAS_CHILDREN: 'There are accounts under this one',
  IN_USE: 'This account has entries, so it can only be closed',
  HAS_BALANCE: 'Bring the balance to zero before closing this account',
  CODE_TAKEN: 'This code is already used',
  CODE_PARENT: 'The code must start with the parent’s code',
  ROOT: 'The five main groups stay as they are',
  MONTH_ORDER: 'Months are locked in order and reopened from the last one',
  MONTH_OPEN: 'This month has not ended yet',
  MONTH_DRAFTS: 'There are drafts in this month. Post or delete them first',
  NOT_APPROVER: 'You are not the person who approves payments today',
  APPROVER_PERSON: 'Only the CEO or the GM can approve payments, and never someone with the Finance role',
  HANDOVER_DATES: 'The dates must run from today or later, first to last',
  HANDOVER_EXISTS: 'Someone is already standing in. End that first',
  PAYMENT_CHANGED: 'This payment changed after you opened it. Look at it again first',
  PAYMENT_STATE: 'This payment has moved on, so this can no longer be done',
  PAYMENT_ACCOUNT: 'Pay from a cash or bank account',
  PAYMENT_LINES: 'A payment goes to accounts that don’t hold money. To move cash between your own accounts, post an entry',
  PAID_BEFORE: 'This date is before the approval. If the money left earlier, mark the payment as already paid and send it again',
  PAID_FUTURE: 'This date can’t be after today',
  ALREADY_ASKED: 'Reversing this entry was already sent for approval',
  NOT_MONEY_OUT: 'Reversing this entry takes no money out, so it needs no approval',
  NEEDS_CHEQUE: 'Cheques are received, cleared and undone from the Cheques page, and given from Payments',
  CHEQUE_STATE: 'This cheque has moved on, so this can no longer be done',
  CHEQUE_DATE: 'This date is before the cheque’s last step',
  CHEQUE_TAKEN: 'A cheque with this number is already recorded',
  CHEQUE_PASSING: 'This cheque is already being passed on in another payment',
  CHEQUE_AMOUNT: 'The payment must be for exactly the amount of the cheque',
  CHEQUE_ACCOUNT: 'Choose a bank account, and an account that doesn’t hold money for what the cheque settles',
  CHEQUE_DETAILS: 'A cheque needs its number and its date',
  BANK_DONE: 'This month is already checked for this account. Open it again first',
  BANK_SUM: 'The two sides must add up to the same amount',
  BANK_CHANGED: 'Some of these lines were matched or removed meanwhile. Look again',
  BANK_CLOSING: 'Enter the closing balance first',
  BANK_GAP: 'The lines and the closing balance do not add up yet',
  SYSTEM_ACCOUNT: 'Nova books to this account by itself, so it stays open with nothing under it',
  SUPPLIER_TAKEN: 'This supplier is already in the list',
  SUPPLIER_TAX_TAKEN: 'Another supplier already has this tax number',
  SUPPLIER_CLOSED: 'This supplier is closed. Open it again first',
  INVOICE_TAKEN: 'This supplier’s invoice with this number is already recorded',
  INVOICE_TAX_TAKEN: 'An invoice with this Tax Authority ID is already recorded',
  INVOICE_SIMILAR: 'An invoice that looks like this one is already recorded. Check that they are not the same',
  INVOICE_LINES: 'Say what the invoice is for, on accounts that don’t hold money',
  INVOICE_PAID: 'Payments are linked to this invoice. Take them off first',
  INVOICE_OVERPAID: 'This is more than what is left to pay on the invoice, or left of the payment',
  INVOICE_STATE: 'This invoice has moved on, so this can no longer be done',
  INVOICE_OPENING: 'These invoices add up to more than the opening balance owed to suppliers',
  COMMISSION_STATE: 'This part of the commission has moved on. Reload to see where it is',
  COMMISSION_NOT_REACHED: 'The client has not paid enough of the price for this part yet',
  COMMISSION_PAID: 'The developer already paid some of this part. Undo that first',
  COMMISSION_OVER: 'This is more than what is left to pay on one of the parts',
  COMMISSION_PARTS: 'Give each part an amount, in order of what the client pays',
  COMMISSION_SHARED: 'The team’s share of this part is in the books. Undo that entry first',
  COMMISSION_VAT: 'The VAT on this part is in the books. Undo that entry first',
  TAX_HELD: 'The tax held back must be more than 0 and less than what is paid',
  VAT_STATE: 'There is no VAT to record on this part. Reload to see where it is',
  SHARE_NOT_SET: 'Someone on this deal has no percentage yet. The CEO sets it first, and 0 means no share',
  SHARE_STATE: 'The team’s share of this part has moved on. Reload to see where it is',
  SHARE_OVER: 'The team’s percentages on this deal add up to more than 100%',
  SHARE_PAID: 'A payment to the team pays some of this share. Cancel or undo that payment first',
  PAYOUT_OVER: 'This is more than can be paid now. A share can be paid as the developer’s money arrives',
  TEAM_ACCOUNT: 'Pay the team from Commissions, so Nova knows whose share is paid',
  STAFF_PERSON: 'Choose the employee who takes the cash',
  STAFF_CASH_OWN: 'Someone else has to settle the cash you hold',
  OWN_PAYOUT: 'You can’t approve a payment to yourself',
  PAYROLL_STATE: 'This payroll has moved on. Reload to see where it is',
  PAYROLL_PAID: 'Some of these salaries are already paid, so the payroll can’t be taken back',
  PAYROLL_PAYS: 'The team’s commission is paid with the salaries now. The CEO approves it, and it goes into the next month’s payroll',
  PAYROLL_ACCOUNT: 'Salaries are booked by the payroll. Pay them from there',
  ADVANCE_ACCOUNT: 'Advances are asked for on the employee’s side and agreed by HR. Pay them from the Payroll page',
  ADVANCE_STATE: 'This advance has moved on. Reload to see where it is',
  ADVANCE_REPAID: 'A salary already paid some of this advance back, so this can’t be undone',
  REGULAR_DONE: 'This one is already prepared, or its date changed. Open Regular payments again',
  STAFF_ACCOUNT: 'Use “Cash for staff” for this account, so Nova knows who holds the cash and when to ask for it',
  STAFF_CASH_OVER: 'This is more than what is left to settle. If they spent more than they took, prepare a payment for the extra',
  STAFF_CASH_SETTLED: 'Part of this cash was already settled. Undo the settlements first',
  STAFF_CASH_DATE: 'This date is before the cash was handed over',
  CHEQUE_OPENING: 'These cheques add up to more than the opening balance of their account',
};

/** A refusal by the rules of the books: 409 with a code. */
export function refuse(code: FinanceError, extra: object = {}): never {
  throw new ConflictException({ ...extra, code, message: MESSAGES[code] });
}

type PgError = { code?: string; constraint?: string; message?: string; cause?: PgError };

/** Turn a refusal by the database's own rules (0015_finance_rules.sql) into the same clear answer. */
export async function asRefusal<T>(work: () => Promise<T>, constraints: Record<string, FinanceError> = {}): Promise<T> {
  try {
    return await work();
  } catch (e) {
    const pg = (e as PgError)?.cause ?? (e as PgError);
    const code = /^FIN_([A-Z_]+)$/.exec(pg?.message ?? '')?.[1] as FinanceError | undefined;
    if (code && FINANCE_ERRORS.includes(code)) refuse(code);
    const known = pg?.constraint ? constraints[pg.constraint] : undefined;
    if (known) refuse(known);
    throw e;
  }
}
