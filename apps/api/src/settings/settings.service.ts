import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { resolveRules, type CompanyRules, type Target } from '@nova/shared';
import { DB } from '../common/tokens';
import { STRUCTURE_MAX, warnIfCapped } from '../common/page';
import type { Db, DbOrTx } from '../database/db';
import { companySettings, personalTargets, users } from '../database/schema';

@Injectable()
export class SettingsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async rules(companyId: string, db: DbOrTx = this.db): Promise<CompanyRules> {
    const [row] = await db.select().from(companySettings).where(eq(companySettings.companyId, companyId));
    return resolveRules(row?.rules);
  }

  async updateRules(companyId: string, userId: string, rules: CompanyRules) {
    await this.db
      .insert(companySettings)
      .values({ companyId, rules, updatedBy: userId })
      .onConflictDoUpdate({
        target: companySettings.companyId,
        set: { rules, updatedBy: userId, updatedAt: new Date() },
      });
    return this.rules(companyId);
  }

  async personalTargets(companyId: string) {
    const rows = await this.db
      .select({
        id: personalTargets.id,
        userId: personalTargets.userId,
        name: users.name,
        interestedPerDay: personalTargets.interestedPerDay,
        meetingsPerWeek: personalTargets.meetingsPerWeek,
        reason: personalTargets.reason,
      })
      .from(personalTargets)
      .innerJoin(users, eq(users.id, personalTargets.userId))
      .where(eq(personalTargets.companyId, companyId))
      .orderBy(asc(users.name), asc(personalTargets.id))
      .limit(STRUCTURE_MAX); // one row per person with a personal target: bounded by headcount
    return warnIfCapped(rows, 'personal targets');
  }

  async setPersonalTarget(companyId: string, input: { userId: string; interestedPerDay: number; meetingsPerWeek: number; reason?: string | null }) {
    await this.db
      .insert(personalTargets)
      .values({ companyId, ...input })
      .onConflictDoUpdate({
        target: [personalTargets.companyId, personalTargets.userId],
        set: { interestedPerDay: input.interestedPerDay, meetingsPerWeek: input.meetingsPerWeek, reason: input.reason ?? null },
      });
  }

  async removePersonalTarget(companyId: string, userId: string) {
    await this.db
      .delete(personalTargets)
      .where(and(eq(personalTargets.companyId, companyId), eq(personalTargets.userId, userId)));
  }

  /** Target per salesman: their personal target, else the company default. */
  async targetsFor(companyId: string, userIds: string[]): Promise<Map<string, Target>> {
    const rules = await this.rules(companyId);
    const out = new Map<string, Target>(userIds.map((id) => [id, { ...rules.targets }]));
    if (!userIds.length) return out;
    const rows = await this.db
      .select()
      .from(personalTargets)
      .where(and(eq(personalTargets.companyId, companyId), inArray(personalTargets.userId, userIds)));
    for (const r of rows) out.set(r.userId, { interestedPerDay: r.interestedPerDay, meetingsPerWeek: r.meetingsPerWeek });
    return out;
  }
}
