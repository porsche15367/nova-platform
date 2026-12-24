import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { fmtPercent, TAX_KINDS, taxOn, type TaxKind, type TaxRateInput, type TaxRates } from '@nova/shared';
import type { CompanyActor } from '../auth/decorators';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { taxRates, users } from '../database/schema';
import { BooksService } from './books.service';
import { EntriesService } from './entries.service';

const HISTORY = 200;

/** Tax rates, and the entries they make. Until the accountant enters a rate, there is no tax. */
@Injectable()
export class TaxesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly books: BooksService,
    private readonly entries: EntriesService,
  ) {}

  async rates(a: CompanyActor): Promise<TaxRates> {
    const [history, now] = await Promise.all([
      this.db
        .select({ id: taxRates.id, kind: taxRates.kind, percent: taxRates.percent, startsOn: taxRates.startsOn, reason: taxRates.reason, setByName: users.name, setAt: taxRates.createdAt })
        .from(taxRates)
        .innerJoin(users, eq(users.id, taxRates.setBy))
        .where(eq(taxRates.companyId, a.companyId))
        .orderBy(desc(taxRates.createdAt), desc(taxRates.id))
        .limit(HISTORY),
      Promise.all(TAX_KINDS.map(async (k) => [k, await this.inForce(a.companyId, k)] as const)),
    ]);
    return { now: Object.fromEntries(now) as TaxRates['now'], history: history.map((r) => ({ ...r, setAt: r.setAt.toISOString() })) };
  }

  private async inForce(companyId: string, kind: TaxKind) {
    const [r] = await this.db
      .select({ percent: taxRates.percent, startsOn: taxRates.startsOn })
      .from(taxRates)
      .where(and(eq(taxRates.companyId, companyId), eq(taxRates.kind, kind), sql`${taxRates.startsOn} <= ${businessDay()}`))
      .orderBy(desc(taxRates.startsOn), desc(taxRates.createdAt))
      .limit(1);
    return r ?? null;
  }

  private async on(db: DbOrTx, companyId: string, kind: TaxKind, day: string): Promise<number> {
    const { rows } = await db.execute(sql`select coalesce(tax_rate(${companyId}, ${kind}, ${day}::date), 0) as percent`);
    return Number(rows[0].percent);
  }

  /** What is already in the books keeps the tax it had. */
  async set(a: CompanyActor, b: TaxRateInput): Promise<TaxRates> {
    await this.db.transaction(async (tx) => {
      await this.books.lock(tx, a.companyId);
      await tx.insert(taxRates).values({ companyId: a.companyId, ...b, setBy: a.userId });
      await this.books.log(tx, a, 'TAX_SET', { tax: b.kind, percent: `${fmtPercent(b.percent)}%`, fromDay: b.startsOn, reason: b.reason });
    });
    return this.rates(a);
  }

  /** The VAT on a part of commission, as an entry of its own. False when there is none to add. */
  async bookVat(tx: Tx, a: CompanyActor, p: { partId: string; amount: number; rateOn: string; date: string; memo: string }): Promise<boolean> {
    const vat = taxOn(p.amount, await this.on(tx, a.companyId, 'VAT', p.rateOn));
    if (!vat) return false;
    await this.entries.bookVat(tx, a, {
      partId: p.partId,
      date: p.date,
      memo: p.memo,
      lines: [
        { accountId: await this.books.accountFor(tx, a.companyId, 'DEVELOPERS'), amount: vat },
        { accountId: await this.books.accountFor(tx, a.companyId, 'VAT_OUT'), amount: -vat },
      ],
    });
    return true;
  }
}
