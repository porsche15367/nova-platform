import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Role } from '@nova/shared';
import { createDb, type Db } from './database/db';
import { companies, memberships, orgUnits, users } from './database/schema';
import { hashPassword } from './auth/password';
import { ensureEmployeeFiles, seedHr } from './demo/hr';
import { ensureGroup } from './group';

/**
 * The demo password. The well-known default is for local development and tests only: in a production build
 * (NODE_ENV=production, which staging also runs) the seed needs ALLOW_DEMO_SEED=true and its own SEED_PASSWORD,
 * so demo logins never get a password that is in the repo (P0-3).
 */
export function demoPassword(env: NodeJS.ProcessEnv = process.env): string {
  if (env.NODE_ENV !== 'production') return env.SEED_PASSWORD ?? 'nova-demo-2026';
  if (env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Refusing to add demo data in a production build. Set ALLOW_DEMO_SEED=true only on a demo or staging environment.');
  }
  const pw = env.SEED_PASSWORD ?? '';
  if (pw.length < 12 || pw === 'nova-demo-2026') throw new Error('Set SEED_PASSWORD to a strong password of at least 12 characters (not the repo default).');
  return pw;
}

/**
 * Demo data matching the approved design: the whole group (every sector and company), then demo people in
 * the brokerage company: two sales units, three teams, operations, finance, a GM and a group CEO.
 * Safe to run twice: the group is only topped up, and people are skipped if the demo CEO exists.
 */
export async function seedDemo(db: Db, password = demoPassword()) {
  await ensureGroup(db);
  const [exists] = await db.select().from(users).where(eq(users.email, 'ceo@nova.test'));
  if (exists) return { skipped: true as const };
  const hash = await hashPassword(password);

  const company = async (slug: string) => {
    const [c] = await db.select().from(companies).where(eq(companies.slug, slug));
    const [root] = await db
      .select()
      .from(orgUnits)
      .where(and(eq(orgUnits.companyId, c.id), isNull(orgUnits.parentId)));
    return { c, root };
  };
  const nova = await company('nova-marketing');
  const dev = await company('nova-developments');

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
  await ensureEmployeeFiles(db);

  return {
    skipped: false as const,
    companyId: nova.c.id,
    otherCompanyId: dev.c.id,
    units: { sales: sales.id, omarUnit: omarUnit.id, nadiaUnit: nadiaUnit.id, team1: team1.id, team3: team3.id, team5: team5.id, otherCompanySales: devSales.id },
    users: ids,
    password,
  };
}

/** A super admin for the demo: group-wide access like the CEO, in every company, under its own login. */
export async function ensureSuperAdmin(db: Db, password = demoPassword()) {
  const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, 'admin@nova.test'));
  if (exists) return false;
  await db.insert(users).values({ name: 'Super Admin', email: 'admin@nova.test', passwordHash: await hashPassword(password), groupRole: 'CEO' });
  return true;
}

/**
 * Fixes to earlier demo data: the GM had a second role in Nova Developments (the GM runs the marketing
 * company only), and Developments and Brokerage were marked as running brokerage (only Marketing does).
 */
export async function tidyDemo(db: Db) {
  await db
    .update(companies)
    .set({ modules: [] })
    .where(inArray(companies.slug, ['nova-developments', 'nova-brokerage']));
  const [gm] = await db.select().from(users).where(eq(users.email, 'gm@nova.test'));
  const [dev] = await db.select().from(companies).where(eq(companies.slug, 'nova-developments'));
  if (gm && dev) await db.delete(memberships).where(and(eq(memberships.userId, gm.id), eq(memberships.companyId, dev.id)));
}

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  // Runs on every deploy (railway.json pre-deploy). A real production environment simply skips demo data;
  // a demo or staging one opts in with ALLOW_DEMO_SEED=true and its own SEED_PASSWORD.
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    console.log('Demo data skipped: production build without ALLOW_DEMO_SEED=true');
    process.exit(0);
  }
  demoPassword(); // a weak or default password fails before touching the database
  const { db, pool } = createDb(url);
  void (async () => {
    try {
      const r = await seedDemo(db);
      console.log(r.skipped ? 'Demo data already there' : 'Demo data added. Sign in as gm@nova.test');
      await tidyDemo(db);
      if (await ensureSuperAdmin(db)) console.log('Super admin added: admin@nova.test');
      console.log('Demo employee files:', JSON.stringify(await seedHr(db, demoPassword())));
      const { seedAttendance } = await import('./demo/attendance');
      console.log('Demo attendance:', JSON.stringify(await seedAttendance(db)));
      const { seedLeave } = await import('./demo/leave');
      console.log('Demo leave:', JSON.stringify(await seedLeave(db)));
      const { seedMoves } = await import('./demo/moves');
      console.log('Demo joining and leaving:', JSON.stringify(await seedMoves(db)));
      const { seedHiring } = await import('./demo/hiring');
      console.log('Demo hiring:', JSON.stringify(await seedHiring(db)));
      const { seedInventory } = await import('./demo/inventory');
      console.log('Demo inventory:', JSON.stringify(await seedInventory(db)));
      const { seedCampaigns } = await import('./demo/campaigns');
      console.log('Demo campaigns:', JSON.stringify(await seedCampaigns(db)));
      // Three weeks of leads, actions, alerts and deals, made through the app's own services.
      if (process.env.SEED_ACTIVITY !== 'false') {
        const { NestFactory } = await import('@nestjs/core');
        const { AppModule } = await import('./app.module');
        const { seedActivity } = await import('./demo/activity');
        const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
        try {
          console.log('Demo activity:', JSON.stringify(await seedActivity(app)));
        } finally {
          await app.close();
        }
      }
      const { linkDemoDeals } = await import('./demo/inventory');
      console.log('Demo deals linked to units:', JSON.stringify(await linkDemoDeals(db)));
    } finally {
      await pool.end();
    }
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
