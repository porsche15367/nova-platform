import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { OwnPay } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { employees } from '../database/schema';
import { payrollOn } from '../finance/payroll-on';
import { AdvancesService } from './advances.service';
import { CommissionApprovalsService } from './commission-approvals.service';
import { ownSlips } from './payroll.service';

/** One person's payslips, advances and commission on its way. */
@Injectable()
export class PayrollOwnService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly advances: AdvancesService,
    private readonly commission: CommissionApprovalsService,
  ) {}

  async of(companyId: string, employeeId: string): Promise<OwnPay> {
    const [e] = await this.db.select({ id: employees.id, userId: employees.userId }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)));
    if (!e) throw new NotFoundException('Employee not found');
    const none = { developer: 0, ceo: 0, next: 0, items: [] };
    if (!(await payrollOn(this.db, companyId))) return { on: false, slips: [], advances: [], commission: none };
    return { on: true, slips: await ownSlips(this.db, e.id), advances: await this.advances.ofEmployee(companyId, e.id), commission: e.userId ? await this.commission.own(companyId, e.userId) : none };
  }
}
