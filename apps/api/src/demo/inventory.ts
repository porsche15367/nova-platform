import { and, asc, count, eq, isNull } from 'drizzle-orm';
import type { Finishing, PropertyStatus, PropertyType } from '@nova/shared';
import type { Db } from '../database/db';
import { companies, deals, developers, projects, properties } from '../database/schema';

/** Developers and projects the demo leads talk about, with what each project sells and its price range (millions). */
const STOCK: Array<{
  developer: string;
  projects: Array<{ name: string; location: string; delivery: number; types: PropertyType[]; from: number; to: number; finishing: Finishing }>;
}> = [
  {
    developer: 'Mountain View',
    projects: [{ name: 'Mountain View iCity', location: 'New Cairo', delivery: 2027, types: ['APARTMENT', 'TOWNHOUSE'], from: 4, to: 9, finishing: 'SEMI_FINISHED' }],
  },
  {
    developer: 'Palm Hills',
    projects: [
      { name: 'Palm Hills October', location: '6th of October', delivery: 2026, types: ['VILLA', 'TWIN_HOUSE'], from: 12, to: 22, finishing: 'CORE_SHELL' },
      { name: 'Badya', location: '6th of October', delivery: 2028, types: ['APARTMENT'], from: 2.5, to: 4.5, finishing: 'FULLY_FINISHED' },
      { name: 'Hacienda Bay', location: 'North Coast', delivery: 2026, types: ['CHALET'], from: 7, to: 14, finishing: 'FULLY_FINISHED' },
    ],
  },
  {
    developer: 'Emaar Misr',
    projects: [
      { name: 'Marassi', location: 'North Coast', delivery: 2027, types: ['CHALET', 'VILLA'], from: 6, to: 18, finishing: 'FULLY_FINISHED' },
      { name: 'Mivida', location: 'New Cairo', delivery: 2026, types: ['APARTMENT', 'VILLA'], from: 6, to: 20, finishing: 'SEMI_FINISHED' },
    ],
  },
  {
    developer: 'SODIC',
    projects: [{ name: 'SODIC East', location: 'New Heliopolis', delivery: 2028, types: ['TOWNHOUSE', 'APARTMENT'], from: 6, to: 12, finishing: 'CORE_SHELL' }],
  },
  {
    developer: 'Ora',
    projects: [{ name: 'Zed East', location: 'New Cairo', delivery: 2028, types: ['APARTMENT', 'DUPLEX'], from: 4, to: 8, finishing: 'FULLY_FINISHED' }],
  },
  {
    developer: 'Hyde Park',
    projects: [{ name: 'Capital Business Park', location: 'New Capital', delivery: 2026, types: ['OFFICE', 'RETAIL', 'CLINIC'], from: 5, to: 12, finishing: 'SEMI_FINISHED' }],
  },
  {
    developer: 'Misr Italia',
    projects: [{ name: 'Il Bosco City', location: 'Mostakbal City', delivery: 2027, types: ['APARTMENT', 'DUPLEX'], from: 3.5, to: 7, finishing: 'SEMI_FINISHED' }],
  },
];

/** Demo stock for the brokerage company: 7 developers, 10 projects, about 90 properties. Skipped if it has any developer. */
export async function seedInventory(db: Db) {
  const [company] = await db.select().from(companies).where(eq(companies.slug, 'nova-marketing'));
  if (!company) return { skipped: true as const };
  const [{ n }] = await db.select({ n: count() }).from(developers).where(eq(developers.companyId, company.id));
  if (n > 0) return { skipped: true as const };

  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  let made = 0;
  for (const d of STOCK) {
    const [dev] = await db.insert(developers).values({ companyId: company.id, name: d.developer }).returning();
    for (const p of d.projects) {
      const [proj] = await db
        .insert(projects)
        .values({ companyId: company.id, developerId: dev.id, name: p.name, location: p.location, deliveryYear: p.delivery })
        .returning();
      const units = 6 + Math.floor(rand() * 7);
      for (let i = 0; i < units; i++) {
        const type = p.types[Math.floor(rand() * p.types.length)];
        const business = type === 'OFFICE' || type === 'RETAIL' || type === 'CLINIC';
        const big = type === 'VILLA' || type === 'TWIN_HOUSE' || type === 'TOWNHOUSE';
        const rooms = business ? null : big ? 3 + Math.floor(rand() * 3) : 1 + Math.floor(rand() * 3);
        const area = business ? 40 + Math.floor(rand() * 120) : big ? 180 + Math.floor(rand() * 220) : 70 + Math.floor(rand() * 130);
        const price = Math.round((p.from + rand() * (p.to - p.from)) * 20) * 50_000;
        const r = rand();
        const status: PropertyStatus = r < 0.7 ? 'AVAILABLE' : r < 0.85 ? 'RESERVED' : 'SOLD';
        const building = big ? null : `B${1 + Math.floor(rand() * 6)}`;
        await db.insert(properties).values({
          companyId: company.id,
          projectId: proj.id,
          code: `${building ?? 'V'}-${String(101 + i * 7 + Math.floor(rand() * 5)).padStart(3, '0')}`,
          propertyType: type,
          building,
          floor: big ? null : Math.floor(rand() * 8),
          areaSqm: area,
          rooms,
          bathrooms: rooms ? Math.max(1, rooms - 1) : 1,
          finishing: p.finishing,
          price,
          status,
        });
        made++;
      }
    }
  }
  return { skipped: false as const, properties: made };
}

/**
 * Ties the demo deals, which were recorded with a typed unit, to Inventory units: each reservation takes an
 * available unit in its project (or the closest in price), a done deal after a reservation keeps that unit,
 * and the units are marked Reserved or Sold. Runs on every seed and only touches deals with no unit linked.
 */
export async function linkDemoDeals(db: Db) {
  const [company] = await db.select().from(companies).where(eq(companies.slug, 'nova-marketing'));
  if (!company) return { linked: 0 };
  const open = await db
    .select()
    .from(deals)
    .where(and(eq(deals.companyId, company.id), isNull(deals.propertyId)))
    .orderBy(asc(deals.createdAt));
  if (!open.length) return { linked: 0 };
  const units = await db
    .select({ id: properties.id, code: properties.code, price: properties.price, status: properties.status, project: projects.name, developer: developers.name })
    .from(properties)
    .innerJoin(projects, eq(projects.id, properties.projectId))
    .innerJoin(developers, eq(developers.id, projects.developerId))
    .where(eq(properties.companyId, company.id));
  const byLead = new Map<string, string>();
  for (const d of await db.select({ leadId: deals.leadId, propertyId: deals.propertyId }).from(deals).where(eq(deals.companyId, company.id))) {
    if (d.propertyId) byLead.set(d.leadId, d.propertyId);
  }
  let linked = 0;
  for (const d of open) {
    let u = units.find((x) => x.id === byLead.get(d.leadId));
    if (!u) {
      const free = units.filter((x) => x.status === 'AVAILABLE');
      const same = free.filter((x) => x.project.toLowerCase() === (d.project ?? '').toLowerCase());
      u = (same.length ? same : free).sort((x, y) => Math.abs(x.price - d.value) - Math.abs(y.price - d.value))[0];
    }
    if (!u) break;
    await db.update(deals).set({ propertyId: u.id, unit: u.code, project: u.project, developer: u.developer }).where(eq(deals.id, d.id));
    if (d.financeStatus !== 'CANCELLED') {
      u.status = d.kind === 'DONE_DEAL' ? 'SOLD' : 'RESERVED';
      await db.update(properties).set({ status: u.status, updatedAt: new Date() }).where(eq(properties.id, u.id));
    }
    byLead.set(d.leadId, u.id);
    linked++;
  }
  return { linked };
}
