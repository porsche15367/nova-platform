import { eq } from 'drizzle-orm';
import type { DbOrTx } from '../database/db';
import { payrollSettings } from '../database/schema';

/** Whether salaries are paid through Nova. Until HR sets payroll up, they are typed as ordinary payments. */
export async function payrollOn(db: DbOrTx, companyId: string): Promise<boolean> {
  const [s] = await db.select({ month: payrollSettings.firstMonth }).from(payrollSettings).where(eq(payrollSettings.companyId, companyId));
  return !!s;
}
