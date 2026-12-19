import { eq } from 'drizzle-orm';
import type { Role } from '@nova/shared';
import { createDb, type Db } from './database/db';
import { companies, memberships, orgUnits, sectors, users } from './database/schema';
import { hashPassword } from './auth/password';

/**
 * Demo data matching the approved design: one brokerage company with two sales units,
 * three teams, operations, finance, a GM and a group CEO, plus a second company to show the group view.
 * Safe to run twice: it does nothing if the demo company exists.
 */
export async function seedDemo(db: Db, password = process.env.SEED_PASSWORD ?? 'nova-demo-2026') {
  const [exists] = await db.select().from(companies).where(eq(companies.slug, 'nova-marketing'));
  if (exists) return { skipped: true as const };
  const hash = await hashPassword(password);

  const [sector] = await db.insert(sectors).values({ name: 'Real estate' }).returning();
  const mk = async (name: string, slug: string) => {
    const [c] = await db.insert(companies).values({ name, slug, sectorId: sector.id }).returning();
    const [root] = await db.insert(orgUnits).values({ companyId: c.id, kind: 'COMPANY', name }).returning();
    return { c, root };
  };
  const nova = await mk('Nova Real Estate Marketing', 'nova-marketing');
  const dev = await mk('Nova Developments', 'nova-developments');

  const unit = async (companyId: string, parentId: string, kind: 'DEPARTMENT' | 'SALES_UNIT' | 'TEAM', name: string) =>
    (await db.insert(orgUnits).values({ companyId, parentId, kind, name }).returning())[0];

  const sales = await unit(nova.c.id, nova.root.id, 'DEPARTMENT', 'Sales');
  const ops = await unit(nova.c.id, nova.root.id, 'DEPARTMENT', 'Operations');
  const fin = await unit(nova.c.id, nova.root.id, 'DEPARTMENT', 'Finance');
  const omarUnit = await unit(nova.c.id, sales.id, 'SALES_UNIT', "Omar Hassan's unit");
  const nadiaUnit = await unit(nova.c.id, sales.id, 'SALES_UNIT', "Nadia Kamel's unit");
  const team1 = await unit(nova.c.id, omarUnit.id, 'TEAM', 'Team 1');
  const team3 = await unit(nova.c.id, omarUnit.id, 'TEAM', 'Team 3');
  const team5 = await unit(nova.c.id, nadiaUnit.id, 'TEAM', 'Team 5');
  const devSales = await unit(dev.c.id, dev.root.id, 'DEPARTMENT', 'Sales');

  const people: Array<[string, string, Role | 'CEO', string, string?]> = [
    ['Hossam Galal', 'ceo@nova.test', 'CEO', nova.root.id],
    ['Khaled Amer', 'gm@nova.test', 'GM', nova.root.id],
    ['Rasha Mounir', 'director@nova.test', 'DIRECTOR', sales.id],
    ['Sara Farid', 'ops@nova.test', 'OPERATIONS', ops.id],
    ['Laila Hamed', 'finance@nova.test', 'FINANCE', fin.id],
    ['Omar Hassan', 'omar@nova.test', 'SALES_MANAGER', omarUnit.id],
    ['Nadia Kamel', 'nadia@nova.test', 'SALES_MANAGER', nadiaUnit.id],
    ['Hady Salem', 'hady@nova.test', 'TEAM_LEADER', team1.id],
    ['Mahmoud Nabil', 'mahmoud@nova.test', 'TEAM_LEADER', team3.id],
    ['Tarek Fahmy', 'tarek@nova.test', 'TEAM_LEADER', team5.id],
    ['Youssef Magdy', 'youssef@nova.test', 'SALESMAN', team3.id],
    ['Ahmed Samir', 'ahmed.samir@nova.test', 'SALESMAN', team3.id],
    ['Mona Ashraf', 'mona@nova.test', 'SALESMAN', team3.id],
    ['Rania Fouad', 'rania@nova.test', 'SALESMAN', team3.id],
    ['Karim Adel', 'karim@nova.test', 'SALESMAN', team1.id],
    ['Dina Wael', 'dina@nova.test', 'SALESMAN', team1.id],
    ['Sherif Lotfy', 'sherif@nova.test', 'SALESMAN', team5.id],
    ['Hana Mostafa', 'hana@nova.test', 'SALESMAN', team5.id],
  ];
  const ids: Record<string, string> = {};
  for (const [name, email, role, unitId] of people) {
    const [u] = await db
      .insert(users)
      .values({ name, email, passwordHash: hash, groupRole: role === 'CEO' ? 'CEO' : null })
      .returning();
    ids[email] = u.id;
    if (role !== 'CEO') await db.insert(memberships).values({ userId: u.id, companyId: nova.c.id, orgUnitId: unitId, role });
  }
  // The CEO can make one person work in two companies: the GM also runs sales at Nova Developments.
  await db.insert(memberships).values({ userId: ids['gm@nova.test'], companyId: dev.c.id, orgUnitId: devSales.id, role: 'GM' });

  return {
    skipped: false as const,
    companyId: nova.c.id,
    otherCompanyId: dev.c.id,
    units: { sales: sales.id, omarUnit: omarUnit.id, nadiaUnit: nadiaUnit.id, team1: team1.id, team3: team3.id, team5: team5.id, otherCompanySales: devSales.id },
    users: ids,
    password,
  };
}

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const { db, pool } = createDb(url);
  seedDemo(db)
    .then((r) => console.log(r.skipped ? 'Demo data already there' : 'Demo data added. Sign in as gm@nova.test'))
    .finally(() => pool.end());
}
