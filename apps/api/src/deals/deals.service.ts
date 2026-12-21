import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { DealItem, FinanceStatus } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { attachments, clients, deals, leadEvents, orgUnits, properties, users } from '../database/schema';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { AccessService } from '../leads/access.service';

const team = alias(orgUnits, 'team');

@Injectable()
export class DealsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: AccessService,
  ) {}

  async list(a: CompanyActor, f: { mine?: boolean; status?: FinanceStatus }): Promise<DealItem[]> {
    const conds: SQL[] = [this.access.dealScope(a)];
    if (f.mine) conds.push(eq(deals.salesmanId, a.userId));
    if (f.status) conds.push(eq(deals.financeStatus, f.status));
    const rows = await this.db
      .select({
        d: deals,
        client: { id: clients.id, name: clients.name, phone: clients.phoneDisplay },
        salesmanName: users.name,
        teamName: team.name,
      })
      .from(deals)
      .innerJoin(clients, eq(clients.id, deals.clientId))
      .innerJoin(users, eq(users.id, deals.salesmanId))
      .leftJoin(team, eq(team.id, deals.teamId))
      .where(and(...conds))
      .orderBy(desc(deals.createdAt))
      .limit(300);
    const ids = rows.map((r) => r.d.id);
    const pages = ids.length
      ? await this.db
          .select({ id: attachments.id, ownerId: attachments.ownerId, pageNo: attachments.pageNo, fileName: attachments.fileName })
          .from(attachments)
          .where(and(eq(attachments.ownerType, 'deal'), inArray(attachments.ownerId, ids)))
      : [];
    // Units Inventory put back by hand while the deal was live, newest release per deal.
    const releases = ids.length
      ? await this.db
          .select({ dealId: sql<string>`${leadEvents.data}->>'dealId'`, by: users.name, at: leadEvents.createdAt, reason: sql<string>`${leadEvents.data}->>'reason'` })
          .from(leadEvents)
          .leftJoin(users, eq(users.id, leadEvents.actorUserId))
          .where(
            and(
              eq(leadEvents.companyId, a.companyId),
              eq(leadEvents.type, 'UNIT_RELEASED'),
              inArray(leadEvents.leadId, [...new Set(rows.map((r) => r.d.leadId))]),
            ),
          )
          .orderBy(leadEvents.id)
      : [];
    const released = new Map(releases.map((x) => [x.dealId, { by: x.by ?? '', at: x.at.toISOString(), reason: x.reason ?? '' }]));
    return rows.map((r) => ({
      id: r.d.id,
      kind: r.d.kind,
      leadId: r.d.leadId,
      client: r.client,
      salesman: { id: r.d.salesmanId, name: r.salesmanName },
      team: r.d.teamId && r.teamName ? { id: r.d.teamId, name: r.teamName } : null,
      unit: r.d.unit,
      project: r.d.project,
      developer: r.d.developer,
      value: r.d.value,
      financeStatus: r.d.financeStatus,
      contractPages: pages
        .filter((p) => p.ownerId === r.d.id)
        .sort((x, y) => (x.pageNo ?? 0) - (y.pageNo ?? 0))
        .map((p) => ({ id: p.id, pageNo: p.pageNo ?? 0, fileName: p.fileName })),
      createdAt: r.d.createdAt.toISOString(),
      unitReleased: released.get(r.d.id) ?? null,
    }));
  }

  /** Finance moves a deal through its own steps. The full finance cycle comes with the Finance module. */
  async setStatus(a: CompanyActor, id: string, status: FinanceStatus) {
    if (!hasRole(a, 'CEO', 'FINANCE', 'GM')) throw new ForbiddenException();
    return this.db.transaction(async (tx) => {
      const [d] = await tx
        .select()
        .from(deals)
        .where(and(eq(deals.id, id), eq(deals.companyId, a.companyId)))
        .for('update');
      if (!d) throw new NotFoundException();
      const was = d.financeStatus === 'CANCELLED';
      const now = status === 'CANCELLED';
      if (d.propertyId && was !== now) {
        const mine = d.kind === 'DONE_DEAL' ? 'SOLD' : 'RESERVED';
        if (now) {
          // Free the unit. A cancelled done deal falls back to its reservation, if that still stands.
          const [held] = await tx
            .select({ id: deals.id })
            .from(deals)
            .where(and(eq(deals.propertyId, d.propertyId), eq(deals.leadId, d.leadId), eq(deals.kind, 'RESERVATION'), ne(deals.financeStatus, 'CANCELLED'), ne(deals.id, d.id)));
          await tx
            .update(properties)
            .set({ status: d.kind === 'DONE_DEAL' && held ? 'RESERVED' : 'AVAILABLE', updatedAt: new Date() })
            .where(and(eq(properties.id, d.propertyId), eq(properties.status, mine)));
        } else {
          // Bringing a cancelled deal back needs its unit to be free again.
          const [back] = await tx
            .update(properties)
            .set({ status: mine, updatedAt: new Date() })
            .where(and(eq(properties.id, d.propertyId), eq(properties.status, 'AVAILABLE')))
            .returning({ id: properties.id });
          if (!back) throw new ConflictException(`Unit ${d.unit} has been taken since this deal was cancelled`);
        }
      }
      await tx.update(deals).set({ financeStatus: status }).where(eq(deals.id, d.id));
      return { ok: true };
    });
  }
}
