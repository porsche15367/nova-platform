import type { Payslip } from '@nova/shared';
import { describe, expect, it } from 'vitest';
import { bankCsv } from './payroll';

const slip = (b: Partial<Payslip>) => ({ number: 1, name: 'Mona Ali', bankName: 'CIB', bankAccount: 'EG12', net: 1_250_50, method: 'BANK', ...b }) as Payslip;

describe('the list for the bank', () => {
  it('has only transfers, with accounts Excel keeps whole and names it never runs', () => {
    const csv = bankCsv([slip({}), slip({ name: '=1+1', bankAccount: '1234567890123456' }), slip({ method: 'CASH' }), slip({ net: 0 })], 'Salaries');
    expect(csv.trim().split('\r\n').slice(1)).toEqual(['1,Mona Ali,CIB,EG12,1250.50,Salaries', `1,'=1+1,CIB,"=""1234567890123456""",1250.50,Salaries`]);
  });
});
