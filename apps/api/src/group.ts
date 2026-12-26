import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from './database/db';
import { companies, orgUnits, sectors } from './database/schema';

/** Activities become departments under the company. Modules list what the company runs on the platform. */
interface GroupCompany {
  name: string;
  slug: string;
  modules: string[];
  activities: string[];
}

/**
 * The Nova group structure Ahmed approved: four sectors and their companies.
 * The four real estate activities are separate companies. Only Nova Real Estate Marketing runs the
 * brokerage (sales), finance and HR modules on the platform for now; the others have no modules until they come on.
 */
export const GROUP: Array<{ sector: string; companies: GroupCompany[] }> = [
  {
    sector: 'Real Estate',
    companies: [
      { name: 'Nova Real Estate Marketing', slug: 'nova-marketing', modules: ['brokerage', 'finance', 'hr'], activities: [] },
      { name: 'Nova Developments', slug: 'nova-developments', modules: [], activities: ['Real estate development'] },
      { name: 'Nova Brokerage', slug: 'nova-brokerage', modules: [], activities: ['Brokerage'] },
      {
        name: 'Nova Exhibitions & Conferences',
        slug: 'nova-exhibitions',
        modules: [],
        activities: ['Exhibitions and conferences'],
      },
    ],
  },
  {
    sector: 'Contracting & Mining',
    companies: [
      {
        name: 'Nova Contracting',
        slug: 'nova-contracting',
        modules: [],
        activities: ['General supplies', 'Finishing and landscape', 'Industrial zones'],
      },
      { name: 'Nova Mining', slug: 'nova-mining', modules: [], activities: ['Mines', 'Quarries'] },
    ],
  },
  {
    sector: 'Tourism & Advertising',
    companies: [
      { name: 'Nova Tourism', slug: 'nova-tourism', modules: [], activities: ['Hotel management and operation'] },
      { name: 'Nova Advertising', slug: 'nova-advertising', modules: [], activities: ['Installations', 'Ad campaigns'] },
    ],
  },
  {
    sector: 'Production & Export',
    companies: [
      {
        name: 'Nova Agriculture',
        slug: 'nova-agriculture',
        modules: [],
        activities: ['Land reclamation and cultivation', 'Livestock'],
      },
      {
        name: 'Nova Logistics',
        slug: 'nova-logistics',
        modules: [],
        activities: ['Shipping and unloading', 'Containers', 'Land transport'],
      },
      { name: 'Nova Import & Export', slug: 'nova-import-export', modules: [], activities: [] },
    ],
  },
];

/**
 * Makes sure every sector and company in GROUP exists. Safe to run on every deploy:
 * it only adds what is missing and moves existing companies into their sector.
 * It never renames, removes or changes modules of a company that is already there.
 */
export async function ensureGroup(db: Db) {
  let added = 0;
  for (const { sector: sectorName, companies: list } of GROUP) {
    let [sector] = await db.select().from(sectors).where(eq(sectors.name, sectorName));
    // Older demo data called the real estate sector 'Real estate'.
    if (!sector && sectorName === 'Real Estate') {
      const [old] = await db.select().from(sectors).where(eq(sectors.name, 'Real estate'));
      if (old) [sector] = await db.update(sectors).set({ name: sectorName }).where(eq(sectors.id, old.id)).returning();
    }
    if (!sector) [sector] = await db.insert(sectors).values({ name: sectorName }).returning();

    for (const g of list) {
      let [c] = await db.select().from(companies).where(eq(companies.slug, g.slug));
      if (c) {
        if (c.sectorId !== sector.id) await db.update(companies).set({ sectorId: sector.id }).where(eq(companies.id, c.id));
      } else {
        [c] = await db
          .insert(companies)
          .values({ name: g.name, slug: g.slug, sectorId: sector.id, modules: g.modules })
          .returning();
        added++;
      }
      let [root] = await db
        .select()
        .from(orgUnits)
        .where(and(eq(orgUnits.companyId, c.id), isNull(orgUnits.parentId)));
      if (!root) [root] = await db.insert(orgUnits).values({ companyId: c.id, kind: 'COMPANY', name: c.name }).returning();
      const existing = new Set(
        (await db.select({ name: orgUnits.name }).from(orgUnits).where(eq(orgUnits.parentId, root.id))).map((u) => u.name),
      );
      for (const a of g.activities) {
        if (!existing.has(a)) await db.insert(orgUnits).values({ companyId: c.id, parentId: root.id, kind: 'DEPARTMENT', name: a });
      }
    }
  }
  return { added };
}
