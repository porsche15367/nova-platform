import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, ilike, sql } from 'drizzle-orm';
import { normalizePhone, type PersonRef, type Referrer, type ReferrerInput } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { clients, leads, memberships, users } from '../database/schema';

type LeadRow = typeof leads.$inferSelect;
/** The lead's three referrer columns. At most one is set. */
export type ReferrerColumns = Pick<LeadRow, 'referredByClientId' | 'referredByUserId' | 'referredByName'>;
const NOBODY: ReferrerColumns = { referredByClientId: null, referredByUserId: null, referredByName: null };

/** Who sent a client to the company: another client, someone who works there, or somebody else by name. */
@Injectable()
export class ReferralsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Checks a referrer and turns it into the lead's columns. clientId is the client being referred. */
  async resolve(tx: Tx, companyId: string, clientId: string, r: ReferrerInput | null | undefined): Promise<ReferrerColumns> {
    if (!r) return NOBODY;
    if (r.kind === 'OTHER') return { ...NOBODY, referredByName: r.name.trim().replace(/\s+/g, ' ') };
    if (r.kind === 'EMPLOYEE') {
      const [m] = await tx.select({ id: memberships.userId }).from(memberships).where(and(eq(memberships.userId, r.userId), eq(memberships.companyId, companyId))).limit(1);
      if (!m) throw new BadRequestException({ code: 'REFERRER_NOT_FOUND', message: 'Pick an employee from the list' });
      return { ...NOBODY, referredByUserId: r.userId };
    }
    const id = await this.clientByPhone(tx, companyId, r.phone);
    if (!id) throw new BadRequestException({ code: 'REFERRER_NOT_FOUND', message: 'No client has this phone number' });
    if (id === clientId) throw new BadRequestException({ code: 'REFERRER_SELF', message: 'A client cannot refer themselves' });
    return { ...NOBODY, referredByClientId: id };
  }

  /** A sheet's "referred by" cell: a client's phone, an employee's exact name, or anything else kept as it was typed. */
  async fromText(tx: Tx, companyId: string, clientId: string, text: string | null | undefined): Promise<ReferrerColumns> {
    const typed = text?.trim().replace(/\s+/g, ' ');
    if (!typed) return NOBODY;
    if (/^[+\d\s()-]{8,}$/.test(typed)) {
      const id = await this.clientByPhone(tx, companyId, typed);
      if (id === clientId) throw new BadRequestException({ code: 'REFERRER_SELF', message: 'A client cannot refer themselves' });
      if (id) return { ...NOBODY, referredByClientId: id };
    }
    const staff = await tx
      .selectDistinct({ id: users.id })
      .from(users)
      .innerJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.companyId, companyId)))
      .where(sql`lower(${users.name}) = lower(${typed})`)
      .limit(2);
    // Two people with one name: keep the name rather than guess.
    return staff.length === 1 ? { ...NOBODY, referredByUserId: staff[0].id } : { ...NOBODY, referredByName: typed };
  }

  private async clientByPhone(tx: Tx, companyId: string, phone: string): Promise<string | null> {
    const [c] = await tx.select({ id: clients.id }).from(clients).where(and(eq(clients.companyId, companyId), eq(clients.phone, normalizePhone(phone))));
    return c?.id ?? null;
  }

  async of(db: DbOrTx, l: ReferrerColumns): Promise<Referrer | null> {
    if (l.referredByClientId) {
      const [c] = await db.select({ name: clients.name, phone: clients.phoneDisplay }).from(clients).where(eq(clients.id, l.referredByClientId));
      return c ? { kind: 'CLIENT', id: l.referredByClientId, name: c.name, phone: c.phone } : null;
    }
    if (l.referredByUserId) {
      const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, l.referredByUserId));
      return u ? { kind: 'EMPLOYEE', id: l.referredByUserId, name: u.name, phone: null } : null;
    }
    return l.referredByName ? { kind: 'OTHER', id: null, name: l.referredByName, phone: null } : null;
  }

  /** Employees to pick from. Names only: the people who add leads don't manage logins. */
  async employees(companyId: string, q: string): Promise<PersonRef[]> {
    return this.db
      .selectDistinct({ id: users.id, name: users.name })
      .from(users)
      .innerJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.companyId, companyId)))
      .where(and(eq(users.isActive, true), q.trim() ? ilike(users.name, `%${q.trim().replace(/[%_\\]/g, '')}%`) : undefined))
      .orderBy(asc(users.name), asc(users.id))
      .limit(20);
  }
}
