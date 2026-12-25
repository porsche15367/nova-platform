import { and, asc, count, eq, isNull, sql } from 'drizzle-orm';
import { LOST_REASONS, MEETING_PLACES, type LeadSource } from '@nova/shared';
import { addDays, businessDay } from '../common/time';
import type { Db } from '../database/db';
import { campaigns, companies, leads, projects, users } from '../database/schema';

interface DemoCampaign {
  name: string;
  channel: LeadSource;
  project?: string;
  /** Days before today. */
  started: number;
  runsFor?: number;
  budget?: number;
  closed?: boolean;
}

export const DEMO_CAMPAIGNS: DemoCampaign[] = [
  { name: 'Facebook: New Capital apartments', channel: 'FACEBOOK', started: 40, budget: 180_000 },
  { name: 'Facebook: North Coast summer homes', channel: 'FACEBOOK', project: 'Marassi', started: 26, budget: 240_000 },
  { name: 'Instagram: Villas in 6th of October', channel: 'INSTAGRAM', project: 'Palm Hills October', started: 30, budget: 150_000 },
  { name: 'Instagram: Mountain View stories', channel: 'INSTAGRAM', project: 'Mountain View iCity', started: 18, budget: 90_000 },
  { name: 'Website: Contact form', channel: 'WEBSITE', started: 60 },
  { name: 'Hotline: Newspaper ads', channel: 'HOTLINE', started: 35, budget: 70_000 },
  { name: 'Referral: Bring a friend', channel: 'REFERRAL', started: 60 },
  { name: 'Event: Cityscape booth', channel: 'EVENT', started: 45, runsFor: 50, budget: 320_000 },
  { name: 'Facebook: Autumn offers', channel: 'FACEBOOK', started: 100, runsFor: 45, budget: 60_000, closed: true },
];

/**
 * Demo campaigns, and the new fields on demo leads made before those fields existed: which campaign a fresh lead
 * came from, when a booked meeting is, and why a client said no. It only fills what is empty, and only while the
 * company has no campaigns, so it runs once and never touches a campaign someone made.
 */
export async function seedCampaigns(db: Db) {
  const [company] = await db.select().from(companies).where(eq(companies.slug, 'nova-marketing'));
  if (!company) return { skipped: 'no company' as const };
  return db.transaction(async (tx) => {
    const [{ n }] = await tx.select({ n: count() }).from(campaigns).where(eq(campaigns.companyId, company.id));
    if (n) return { skipped: 'already has campaigns' as const };
    const [ops] = await tx.select({ id: users.id }).from(users).where(eq(users.email, 'ops@nova.test'));
    const own = await tx.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.companyId, company.id));
    const today = businessDay();
    const made = await tx
      .insert(campaigns)
      .values(
        // A moment apart, so "newest first" is a steady order.
        DEMO_CAMPAIGNS.map((c, i) => ({
          companyId: company.id,
          name: c.name,
          channel: c.channel,
          projectId: own.find((p) => p.name === c.project)?.id ?? null,
          startsOn: addDays(today, -c.started),
          endsOn: c.runsFor ? addDays(today, c.runsFor - c.started) : null,
          budget: c.budget ?? null,
          status: c.closed ? ('CLOSED' as const) : ('ACTIVE' as const),
          createdBy: ops?.id ?? null,
          createdAt: new Date(Date.now() - c.started * 86_400_000 - i * 1000),
        })),
      )
      .returning();

    const open = made.filter((c) => c.status === 'ACTIVE');
    const old = await tx
      .select({ id: leads.id, source: leads.source })
      .from(leads)
      .where(and(eq(leads.companyId, company.id), eq(leads.kind, 'FRESH'), isNull(leads.campaignId)))
      .orderBy(asc(leads.createdAt), asc(leads.id));
    let linked = 0;
    for (const [i, l] of old.entries()) {
      const fits = open.filter((c) => c.channel === l.source);
      // One in nine stays as "No campaign", as real older leads do.
      if (!fits.length || i % 9 === 8) continue;
      await tx.update(leads).set({ campaignId: fits[i % fits.length].id }).where(eq(leads.id, l.id));
      linked++;
    }

    // Price leads, as it usually does; the other reasons take turns.
    const lost = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.companyId, company.id), eq(leads.status, 'NOT_INTERESTED'), isNull(leads.lostReason)))
      .orderBy(asc(leads.createdAt), asc(leads.id));
    const reasons = LOST_REASONS.filter((r) => r !== 'OTHER');
    for (const [i, l] of lost.entries()) {
      await tx.update(leads).set({ lostReason: i % 3 === 0 ? 'PRICE' : reasons[i % reasons.length] }).where(eq(leads.id, l.id));
    }

    const booked = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.companyId, company.id), eq(leads.status, 'MEETING'), isNull(leads.meetingAt)))
      .orderBy(asc(leads.createdAt), asc(leads.id));
    for (const [i, l] of booked.entries()) {
      // Spread over the next days, at 10:00 to 17:00 Cairo time, with the reminder the app would have set.
      const at = sql`((${addDays(today, 1 + (i % 6))}::date + make_interval(hours => ${10 + ((i * 3) % 8)})) at time zone 'Africa/Cairo')`;
      await tx
        .update(leads)
        .set({ meetingAt: at, meetingPlace: MEETING_PLACES[i % MEETING_PLACES.length], callbackRemindAt: sql`${at} - interval '1 hour'` } as object)
        .where(eq(leads.id, l.id));
    }
    return { skipped: false as const, campaigns: made.length, linked, reasons: lost.length, meetings: booked.length };
  });
}
