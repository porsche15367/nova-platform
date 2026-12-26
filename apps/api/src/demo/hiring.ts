import { eq } from 'drizzle-orm';
import { phoneKey, type CandidateSource, type CandidateStage } from '@nova/shared';
import { addDays, businessDay } from '../common/time';
import type { Db } from '../database/db';
import { candidates, companies, interviews, jobOpenings, memberships, orgUnits, users } from '../database/schema';

/** An open job with a few candidates and an interview, and one waiting for the CEO, in the demo company. Only when it has none. */
export async function seedHiring(db: Db) {
  const [company] = await db.select().from(companies).where(eq(companies.slug, 'nova-marketing'));
  if (!company?.modules.includes('hr')) return { skipped: true as const };
  const companyId = company.id;
  const [has] = await db.select({ id: jobOpenings.id }).from(jobOpenings).where(eq(jobOpenings.companyId, companyId)).limit(1);
  if (has) return { skipped: true as const };
  const people = new Map((await db.select({ id: users.id, email: users.email, unitId: orgUnits.id }).from(users).innerJoin(memberships, eq(memberships.userId, users.id)).innerJoin(orgUnits, eq(orgUnits.id, memberships.orgUnitId)).where(eq(memberships.companyId, companyId))).map((p) => [p.email.split('@')[0], p]));
  const [hr, omar, youssef, nadia] = ['hr', 'omar', 'youssef', 'nadia'].map((n) => people.get(n));
  const [ceo] = await db.select({ id: users.id }).from(users).where(eq(users.groupRole, 'CEO')).limit(1);
  if (!hr || !omar || !youssef || !nadia || !ceo) return { skipped: true as const };
  const [job] = await db
    .insert(jobOpenings)
    .values([
      { companyId, title: 'Property consultant', orgUnitId: omar.unitId, wanted: 2, reason: 'A new project in New Cairo', salaryFrom: 900_000, salaryTo: 1_200_000, status: 'OPEN', askedBy: omar.id, decidedBy: ceo.id, decidedAt: new Date() },
      { companyId, title: 'Team leader', orgUnitId: nadia.unitId, wanted: 1, reason: 'The team grew to nine people', status: 'ASKED', askedBy: nadia.id },
    ])
    .returning({ id: jobOpenings.id });
  const list: Array<{ name: string; phone: string; source: CandidateSource; stage: CandidateStage; referredBy?: string; expects?: number }> = [
    { name: 'Nour Samy', phone: '0100 777 8899', source: 'EMPLOYEE', stage: 'INTERVIEW', referredBy: youssef.id },
    { name: 'Hossam Aly', phone: '0122 333 4455', source: 'WUZZUF', stage: 'NEW', expects: 1_100_000 },
    { name: 'Malak Tamer', phone: '0111 222 3344', source: 'LINKEDIN', stage: 'NEW' },
  ];
  const [nour] = await db.insert(candidates).values(list.map((c) => ({ ...c, companyId, openingId: job.id, phoneKey: phoneKey(c.phone), addedBy: c.referredBy ?? hr.id }))).returning({ id: candidates.id });
  await db.insert(interviews).values({ companyId, candidateId: nour.id, interviewerId: omar.id, at: new Date(`${addDays(businessDay(), 1)}T10:00:00Z`), place: 'Meeting room', bookedBy: hr.id });
  return { jobs: 2, candidates: list.length };
}
