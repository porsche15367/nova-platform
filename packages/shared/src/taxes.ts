/** Tax rates are settings the accountant enters. Nova knows none by itself, and with none it records no tax. Percentages are hundredths of a percent. */

/** What Nova holds back when it pays a supplier, by what was bought, and pays the Tax Authority for them. */
export const SUPPLIER_TAX_KINDS = ['HOLD_SUPPLIES', 'HOLD_SERVICES', 'HOLD_COMMISSIONS'] as const;
export type SupplierTaxKind = (typeof SUPPLIER_TAX_KINDS)[number];

/** VAT: what Nova adds to its commission. DEVELOPER_HOLDS: what a developer holds back from Nova, before VAT, and pays the Tax Authority. */
export const TAX_KINDS = ['VAT', 'DEVELOPER_HOLDS', ...SUPPLIER_TAX_KINDS] as const;
export type TaxKind = (typeof TAX_KINDS)[number];

export interface TaxRate {
  id: string;
  kind: TaxKind;
  percent: number;
  /** Counts for what is recorded from this day. */
  startsOn: string;
  reason: string;
  setByName: string;
  setAt: string;
}
export interface TaxRates {
  /** In force today. Null when none was ever set. */
  now: Record<TaxKind, { percent: number; startsOn: string } | null>;
  /** Every rate set, newest first. */
  history: TaxRate[];
}
export interface TaxRateInput {
  kind: TaxKind;
  percent: number;
  startsOn: string;
  reason: string;
}

/** The tax on an amount. */
export const taxOn = (amount: number, percent: number) => Math.round((amount * percent) / 10_000);

/** Tax held back from a supplier. The accountant can change the amount Nova suggests. */
export interface SupplierHold {
  kind: SupplierTaxKind;
  amount: number;
}
