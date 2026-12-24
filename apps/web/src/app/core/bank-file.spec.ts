import { describe, expect, it } from 'vitest';
import { readBankText } from './bank-file';

describe('readBankText', () => {
  it('finds the heading row and reads money in and out', () => {
    const csv = 'Account,100200\n\nTransaction Date,Value Date,Description,Debit,Credit,Balance\n05/12/2026,06/12/2026,"Rent, City Tower","25,000.00",,75000\n04/12/2026,04/12/2026,Transfer,,"40,000.50",115000.5\n,,Closing balance,,,115000.5\n';
    expect(readBankText(csv)).toEqual({
      rows: [
        { date: '2026-12-05', description: 'Rent, City Tower', amount: -25_000_00 },
        { date: '2026-12-04', description: 'Transfer', amount: 40_000_50 },
      ],
      unread: 0,
    });
  });
  it('reads Arabic headings, pasted from Excel, with one signed amount', () => {
    const r = readBankText('التاريخ\tالبيان\tالمبلغ\n٣١/١٢/٢٠٢٦\tمصاريف\t(١٥٠٫٥٠)\n2026-12-30\tإيداع\t1,000\n99/99/2026\tخطأ\t5');
    expect(r).toEqual({ rows: [{ date: '2026-12-31', description: 'مصاريف', amount: -150_50 }, { date: '2026-12-30', description: 'إيداع', amount: 1_000_00 }], unread: 1 });
  });
  it('reads month-first dates only when the file can be nothing else, and named months', () => {
    expect(readBankText('Date;Details;Amount\n12/25/2026;a;1\n12/03/2026;b;2')!.rows.map((r) => r.date)).toEqual(['2026-12-25', '2026-12-03']);
    expect(readBankText('Date,Details,Amount\n03-Dec-26,b,-2.5')!.rows).toEqual([{ date: '2026-12-03', description: 'b', amount: -250 }]);
    expect(readBankText('just,some,text\n1,2,3')).toBeNull();
  });
});
