import type { INestApplicationContext } from '@nestjs/common';
import { and, count, eq } from 'drizzle-orm';
import { MEETING_PLACES, meetingResultNeeded, type LostReason } from '@nova/shared';
import type { CreateLeadInput, FinanceStatus, LeadAction, LeadSource, PropertyType, RecordActionInput } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { attachments, campaigns, companies, companySettings, deals as dealsTable, leadActions, leads, memberships, users } from '../database/schema';
import type { CompanyActor } from '../auth/decorators';
import { LeadsService } from '../leads/leads.service';
import { LeadActionsService } from '../leads/lead-actions.service';
import { EscalationService } from '../leads/escalation.service';
import { ClockService } from '../clock/clock.service';
import { DealsService } from '../deals/deals.service';
import { StorageService } from '../attachments/storage.service';
import { SettingsService } from '../settings/settings.service';

/**
 * Three weeks of believable work in the brokerage company, made through the real services so
 * history, alerts, deals and dashboards all agree. A simulated clock walks from three weeks ago
 * to now; timers that would fire on the way (missed clocks, auto-switches, callbacks) run at
 * their simulated time, and the ones still in the future are handed to the real queue at the end.
 */
export async function seedActivity(app: INestApplicationContext, opts: { days?: number; perDay?: number } = {}) {
  const db = app.get<Db>(DB);
  const [company] = await db.select().from(companies).where(eq(companies.slug, 'nova-marketing'));
  if (!company) return { skipped: 'no company' as const };
  const [{ n }] = await db.select({ n: count() }).from(leads).where(eq(leads.companyId, company.id));
  if (n >= 30) return { skipped: 'already has activity' as const };

  const sim = new Sim(app);
  try {
    return await sim.run(company.id, opts.days ?? 21, opts.perDay ?? 5);
  } finally {
    sim.restore();
  }
}

// ---------- data ----------

const FIRST = ['Mariam', 'Hana', 'Karim', 'Salma', 'Tamer', 'Nour', 'Omar', 'Dalia', 'Youssef', 'Rana', 'Ahmed', 'Mai', 'Hesham', 'Yasmin', 'Amr', 'Farida', 'Mostafa', 'Laila', 'Ziad', 'Reem', 'Sherine', 'Bassem', 'Ola', 'Walid', 'Nadine', 'Sameh', 'Aya', 'Khaled', 'Menna', 'Ehab'];
const LAST = ['Adel', 'Said', 'Nour', 'Fathy', 'Aziz', 'Hany', 'Lotfy', 'Samy', 'Kamal', 'Galal', 'Hassan', 'Reda', 'Ezz', 'Mansour', 'Shafik', 'Wahba', 'Zaki', 'Naguib', 'Rashad', 'Fouad'];
const PROJECTS: Array<[string, string, PropertyType[], number, number]> = [
  ['Mountain View iCity', 'Mountain View', ['APARTMENT', 'TOWNHOUSE'], 4, 9],
  ['Palm Hills October', 'Palm Hills', ['VILLA', 'TWIN_HOUSE'], 12, 22],
  ['Marassi', 'Emaar Misr', ['CHALET', 'VILLA'], 6, 18],
  ['SODIC East', 'SODIC', ['TOWNHOUSE', 'APARTMENT'], 6, 12],
  ['Zed East', 'Ora', ['APARTMENT', 'DUPLEX'], 4, 8],
  ['Mivida', 'Emaar Misr', ['APARTMENT', 'VILLA'], 6, 20],
  ['Badya', 'Palm Hills', ['APARTMENT'], 2.5, 4.5],
  ['Capital Business Park', 'Hyde Park', ['OFFICE', 'RETAIL', 'CLINIC'], 5, 12],
  ['Hacienda Bay', 'Palm Hills', ['CHALET'], 7, 14],
  ['Il Bosco City', 'Misr Italia', ['APARTMENT', 'DUPLEX'], 3.5, 7],
];
const SOURCES: LeadSource[] = ['FACEBOOK', 'FACEBOOK', 'FACEBOOK', 'INSTAGRAM', 'INSTAGRAM', 'WEBSITE', 'HOTLINE', 'REFERRAL', 'EVENT'];
const NOTES: Partial<Record<LeadAction, string[]>> = {
  CALL_BACK: ['Busy at work, call after 5', 'Asked to call tomorrow morning', 'Driving, call back later', 'Wants to check with spouse first'],
  INTERESTED: ['Likes the layout, wants prices', 'Interested, sent the brochure on WhatsApp', 'Wants a ground floor with garden', 'Asked about installments over 8 years'],
  MEETING: ['Site visit booked', 'Meeting at the sales center', 'Zoom call with the family', 'Visit with the developer team'],
  NOT_REACHABLE: ['Phone switched off', 'No answer twice', 'Wrong number on first try', 'Rang out'],
  RESERVATION: ['Paid the reservation fee'],
  DONE_DEAL: ['Contract signed'],
};

/** Why clients say no, with the note a salesman would write. */
const LOST: Array<[LostReason, string]> = [
  ['PRICE', 'Budget too low for the area'],
  ['PRICE', 'Prices went up since they last asked'],
  ['BOUGHT_ELSEWHERE', 'Already bought elsewhere'],
  ['DELIVERY_DATE', 'Wants ready-to-move only'],
  ['NOT_LOOKING', 'Not looking anymore'],
  ['LOCATION', 'Too far from work'],
  ['PAYMENT_PLAN', 'Wants longer installments'],
  ['WRONG_NUMBER', 'Someone else answers this number'],
];

/** Salesmen by team, and who leads each team, as in the demo org. */
const TEAMS = {
  team1: { tl: 'hady@nova.test', sm: 'omar@nova.test', men: ['karim@nova.test', 'dina@nova.test'] },
  team3: { tl: 'mahmoud@nova.test', sm: 'omar@nova.test', men: ['youssef@nova.test', 'ahmed.samir@nova.test', 'mona@nova.test', 'rania@nova.test'] },
  team5: { tl: 'tarek@nova.test', sm: 'nadia@nova.test', men: ['sherif@nova.test', 'hana@nova.test'] },
};

// ---------- the simulator ----------

const MIN = 60_000;
const RealDate = Date;

interface Step {
  at: number;
  seq: number;
  run: () => Promise<void>;
}

type Job =
  | { kind: 'expire'; leadId: string; seq: number }
  | { kind: 'auto-switch'; leadId: string; seq: number; level: number }
  | { kind: 'callback-due'; leadId: string; seq: number; actionId: string }
  | { kind: 'callback-missed'; leadId: string; actionId: string };

class Sim {
  private now = RealDate.now();
  private order = 0;
  private steps: Step[] = [];
  private jobs = new Map<string, Job & { at: number }>();
  private rand = mulberry32(20261219);
  private readonly db: Db;
  private readonly leads: LeadsService;
  private readonly actions: LeadActionsService;
  private readonly esc: EscalationService;
  private readonly clock: ClockService;
  private readonly deals: DealsService;
  private readonly storage: StorageService;
  private readonly settings: SettingsService;
  private readonly original: Partial<Record<keyof ClockService, unknown>> = {};
  private actors = new Map<string, CompanyActor>();
  private ids = new Map<string, string>();
  private companyId = '';
  private campaigns: Array<{ id: string; channel: LeadSource }> = [];
  private stats = { leads: 0, actions: 0, deals: 0, autoSwitches: 0, alerts: 0 };

  constructor(app: INestApplicationContext) {
    this.db = app.get<Db>(DB);
    this.leads = app.get(LeadsService);
    this.actions = app.get(LeadActionsService);
    this.esc = app.get(EscalationService);
    this.clock = app.get(ClockService);
    this.deals = app.get(DealsService);
    this.storage = app.get(StorageService);
    this.settings = app.get(SettingsService);
    this.patchTime();
    this.patchClock();
  }

  // Everything in this process reads the simulated time while it runs.
  private patchTime() {
    const self = this;
    class SimDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(self.now);
        else super(...(args as [string]));
      }
      static now() {
        return self.now;
      }
    }
    globalThis.Date = SimDate as DateConstructor;
  }

  // Timers go to an in-memory list instead of the real queue.
  private patchClock() {
    const c = this.clock;
    for (const k of ['scheduleExpiry', 'cancelExpiry', 'scheduleAutoSwitch', 'scheduleCallback', 'scheduleCallbackMissed'] as const) {
      this.original[k] = c[k].bind(c);
    }
    c.scheduleExpiry = async (leadId, seq, deadline) => {
      this.jobs.set(`e:${leadId}:${seq}`, { kind: 'expire', leadId, seq, at: deadline.getTime() });
    };
    c.cancelExpiry = async (leadId, seq) => {
      this.jobs.delete(`e:${leadId}:${seq}`);
    };
    c.scheduleAutoSwitch = async (leadId, seq, level, afterMinutes) => {
      this.jobs.set(`a:${leadId}:${seq}:${level}`, { kind: 'auto-switch', leadId, seq, level, at: this.now + afterMinutes * MIN });
    };
    c.scheduleCallback = async (leadId, seq, actionId, at) => {
      this.jobs.set(`c:${actionId}`, { kind: 'callback-due', leadId, seq, actionId, at: at.getTime() });
    };
    c.scheduleCallbackMissed = async (leadId, actionId, afterMinutes) => {
      this.jobs.set(`m:${actionId}`, { kind: 'callback-missed', leadId, actionId, at: this.now + afterMinutes * MIN });
    };
  }

  restore() {
    globalThis.Date = RealDate;
    Object.assign(this.clock, this.original);
  }

  async run(companyId: string, days: number, perDay: number) {
    this.companyId = companyId;
    await this.loadPeople();
    await this.useDemoRules();
    this.campaigns = await this.db
      .select({ id: campaigns.id, channel: campaigns.channel })
      .from(campaigns)
      .where(and(eq(campaigns.companyId, companyId), eq(campaigns.status, 'ACTIVE')));
    if (!this.campaigns.length) throw new Error('Demo activity needs campaigns: run seedCampaigns first');
    const end = RealDate.now();

    // Plan the leads: weekdays (Sun–Thu in Cairo) get more than Fri/Sat; today stops at the current hour.
    for (let d = days; d >= 0; d--) {
      const day = startOfCairoDay(end - d * 86_400_000);
      const weekday = new RealDate(day + 12 * 3600_000).getUTCDay();
      const busy = weekday === 5 || weekday === 6 ? 0.5 : 1;
      const count = Math.max(1, Math.round(perDay * busy * (0.7 + this.rand() * 0.6)));
      for (let i = 0; i < count; i++) {
        const at = day + (10 + this.rand() * 8) * 3600_000; // 10:00–18:00 Cairo
        if (at > end - 40 * MIN) continue;
        this.add(at, () => this.newLead(d === 0));
      }
    }
    // Cold calls handed straight to two salesmen, a few days back.
    for (const [i, who] of ['youssef@nova.test', 'karim@nova.test', 'sherif@nova.test'].entries()) {
      this.add(startOfCairoDay(end - (3 + i) * 86_400_000) + 11 * 3600_000, () => this.coldCalls(who, 3));
    }

    // Walk the clock from the first planned step: the next step or timer, whichever comes first.
    this.now = Math.min(...this.steps.map((s) => s.at));
    for (;;) {
      const job = [...this.jobs.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      this.steps.sort((a, b) => a.at - b.at || a.seq - b.seq);
      const step = this.steps[0];
      const nextAt = Math.min(job?.[1].at ?? Infinity, step?.at ?? Infinity);
      if (nextAt > end) break;
      this.now = Math.max(this.now, nextAt);
      if (job && job[1].at === nextAt && (!step || job[1].at <= step.at)) {
        this.jobs.delete(job[0]);
        await this.fire(job[1]);
      } else {
        this.steps.shift();
        await step.run().catch((e: Error) => console.warn(`demo step skipped: ${e.message}`));
      }
    }

    // Back to real time: timers still ahead go to the real queue.
    this.restore();
    for (const j of this.jobs.values()) {
      if (j.kind === 'expire') await this.clock.scheduleExpiry(j.leadId, j.seq, new Date(j.at));
      if (j.kind === 'auto-switch') await this.clock.scheduleAutoSwitch(j.leadId, j.seq, j.level, Math.max(0, (j.at - Date.now()) / MIN));
      if (j.kind === 'callback-due') await this.clock.scheduleCallback(j.leadId, j.seq, j.actionId, new Date(j.at));
      if (j.kind === 'callback-missed') await this.clock.scheduleCallbackMissed(j.leadId, j.actionId, Math.max(0, (j.at - Date.now()) / MIN));
    }
    await this.financeReview();
    return { skipped: false as const, ...this.stats };
  }

  private async fire(j: Job) {
    if (j.kind === 'expire' && (await this.esc.expire(j.leadId, j.seq)) === 'expired') this.stats.alerts++;
    if (j.kind === 'auto-switch' && (await this.esc.autoSwitch(j.leadId, j.seq, j.level)) === 'switched') {
      this.stats.autoSwitches++;
      this.followUp(j.leadId, 4 + this.rand() * 8); // The new salesman picks it up.
    }
    if (j.kind === 'callback-due') await this.esc.callbackDue(j.leadId, j.actionId);
    if (j.kind === 'callback-missed' && (await this.esc.callbackMissed(j.leadId, j.actionId)) === 'sent') this.stats.alerts++;
  }

  private add(at: number, run: () => Promise<void>) {
    this.steps.push({ at, seq: this.order++, run });
  }

  private pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.rand() * list.length)];
  }

  // ---------- people ----------

  private async loadPeople() {
    const rows = await this.db
      .select({ userId: users.id, name: users.name, email: users.email, groupRole: users.groupRole, mid: memberships.id, unit: memberships.orgUnitId, role: memberships.role })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.companyId, this.companyId), eq(users.isActive, true)));
    for (const r of rows) {
      this.ids.set(r.email, r.userId);
      const a: CompanyActor = this.actors.get(r.email) ?? {
        userId: r.userId,
        name: r.name,
        groupRole: r.groupRole === 'CEO' ? 'CEO' : null,
        sessionId: 'demo-seed',
        companyId: this.companyId,
        memberships: [],
      };
      a.memberships.push({ id: r.mid, orgUnitId: r.unit, role: r.role });
      this.actors.set(r.email, a);
    }
  }

  private as(email: string): CompanyActor {
    const a = this.actors.get(email);
    if (!a) throw new Error(`${email} is not in the company`);
    return a;
  }

  private emailOf(userId: string | null) {
    for (const [e, id] of this.ids) if (id === userId) return e;
    return null;
  }

  /** Timers on, as the company would run them: switch to a teammate after a missed clock, then to the unit. */
  private async useDemoRules() {
    const [row] = await this.db.select().from(companySettings).where(eq(companySettings.companyId, this.companyId));
    if (row && Object.keys(row.rules ?? {}).length) return;
    const rules = await this.settings.rules(this.companyId);
    rules.autoSwitch.sameTeam = { enabled: true, afterMinutes: 0, maxSalesmen: 1 };
    rules.autoSwitch.sameUnit = { enabled: true, afterMinutes: 15 };
    await this.db
      .insert(companySettings)
      .values({ companyId: this.companyId, rules, updatedBy: this.ids.get('gm@nova.test') ?? null })
      .onConflictDoUpdate({ target: companySettings.companyId, set: { rules } });
  }

  // ---------- stories ----------

  private input(kind: 'FRESH' | 'COLD' = 'FRESH'): CreateLeadInput {
    const source = kind === 'COLD' ? 'OTHER' : this.pick(SOURCES);
    const fits = this.campaigns.filter((c) => c.channel === source);
    const [project, developer, types, lo, hi] = this.pick(PROJECTS);
    const type = this.pick(types);
    const rooms = type === 'OFFICE' || type === 'RETAIL' || type === 'CLINIC' ? null : 2 + Math.floor(this.rand() * 3);
    const min = Math.round((lo + this.rand() * (hi - lo) * 0.6) * 10) * 100_000;
    return {
      clientName: `${this.pick(FIRST)} ${this.pick(LAST)}`,
      phone: `01${this.pick(['0', '1', '2', '5'])}${String(Math.floor(this.rand() * 1e8)).padStart(8, '0')}`,
      source,
      campaignId: kind === 'COLD' ? undefined : this.pick(fits.length ? fits : this.campaigns).id,
      kind,
      propertyType: kind === 'COLD' ? undefined : type,
      rooms: kind === 'COLD' ? undefined : rooms,
      bathrooms: kind === 'COLD' || !rooms ? undefined : Math.max(1, rooms - 1),
      project: kind === 'COLD' || this.rand() < 0.2 ? undefined : project,
      developer: kind === 'COLD' || this.rand() < 0.4 ? undefined : developer,
      budgetMin: kind === 'COLD' ? undefined : min,
      budgetMax: kind === 'COLD' ? undefined : Math.round(min * (1.2 + this.rand() * 0.4) / 100_000) * 100_000,
    };
  }

  /** A fresh lead: Operations adds it and it moves down the chain. Recent ones may still be on the way down. */
  private async newLead(recent: boolean) {
    const { id } = await this.leads.create(this.as('ops@nova.test'), this.input());
    this.stats.leads++;
    const team = this.pick(['team1', 'team3', 'team3', 'team3', 'team5', 'team5'] as const);
    const t = TEAMS[team];
    // How far it got: most reach a salesman; a few of today's still wait with a manager or leader.
    const stopAt = recent ? this.pick(['OPS', 'SM', 'TL', 'MAN', 'MAN'] as const) : 'MAN';
    if (stopAt === 'OPS') return;
    const slow = this.rand() < 0.06; // Sometimes someone sits on it past the clock.
    let at = this.now + (slow ? 18 + this.rand() * 10 : 3 + this.rand() * 9) * MIN;
    this.add(at, async () => {
      await this.leads.assign(this.as('ops@nova.test'), id, this.ids.get(t.sm)!);
    });
    if (stopAt === 'SM') return;
    at += (4 + this.rand() * 9) * MIN;
    this.add(at, async () => {
      await this.leads.assign(this.as(t.sm), id, this.ids.get(t.tl)!);
    });
    if (stopAt === 'TL') return;
    at += (3 + this.rand() * 8) * MIN;
    const man = this.pick(t.men);
    this.add(at, async () => {
      await this.leads.assign(this.as(t.tl), id, this.ids.get(man)!);
      // Usually a quick first call; now and then the clock runs out and the lead moves on its own.
      const late = this.rand() < 0.12;
      if (!late) this.followUp(id, 2 + this.rand() * 11);
    });
  }

  /** Cold numbers handed down the chain in a batch for one salesman. */
  private async coldCalls(email: string, n: number) {
    const team = Object.values(TEAMS).find((t) => t.men.includes(email))!;
    for (let i = 0; i < n; i++) {
      const { id } = await this.leads.create(this.as('ops@nova.test'), this.input('COLD'));
      this.stats.leads++;
      await this.leads.assign(this.as('ops@nova.test'), id, this.ids.get(team.sm)!);
      await this.leads.assign(this.as(team.sm), id, this.ids.get(team.tl)!);
      await this.leads.assign(this.as(team.tl), id, this.ids.get(email)!);
      this.followUp(id, 10 + i * 7 + this.rand() * 10);
    }
  }

  /** The holder's next move after `minutes`, based on where the lead stands then. */
  private followUp(leadId: string, minutes: number) {
    this.add(this.now + minutes * MIN, () => this.act(leadId));
  }

  private async act(leadId: string) {
    const [lead] = await this.db.select().from(leads).where(eq(leads.id, leadId));
    if (!lead || lead.stage !== 'SALESMAN' || !lead.holderUserId) return;
    const email = this.emailOf(lead.holderUserId);
    if (!email) return;
    const tries = (await this.db.select({ n: count() }).from(leadActions).where(eq(leadActions.leadId, leadId)))[0].n;
    const action = this.nextAction(lead.status, tries, lead.kind === 'COLD');
    if (!action) return;
    const input: RecordActionInput = { action, note: this.rand() < 0.75 ? this.pick(NOTES[action] ?? ['']) || undefined : undefined };
    let next: number | null = null;
    if (meetingResultNeeded(lead)) input.meetingResult = action === 'CALL_BACK' && this.rand() < 0.6 ? 'NO_SHOW' : 'HELD';
    if (action === 'NOT_INTERESTED') [input.lostReason, input.note] = this.pick(LOST);
    if (action === 'CALL_BACK') {
      const hours = this.pick([2, 3, 5, 20, 24, 44]);
      const cb = this.now + hours * 3600_000;
      input.callbackAt = new RealDate(cb).toISOString();
      // Most callbacks happen on time; some are missed and the managers hear about it.
      if (this.rand() < 0.8) next = (cb - this.now) / MIN + 2 + this.rand() * 8;
    } else if (action === 'NOT_REACHABLE') next = (3 + this.rand() * 40) * 60;
    else if (action === 'INTERESTED') next = (6 + this.rand() * 60) * 60;
    else if (action === 'MEETING') {
      // A meeting on one of the next days, between 11:00 and 18:00, and its result an hour or so after it.
      const at = startOfCairoDay(this.now + (1 + Math.floor(this.rand() * 4)) * 86_400_000) + (11 + Math.floor(this.rand() * 14) / 2) * 3600_000;
      input.meetingAt = new RealDate(at).toISOString();
      input.meetingPlace = this.pick(MEETING_PLACES);
      next = (at - this.now) / MIN + 50 + this.rand() * 40;
    }
    if (action === 'RESERVATION' || action === 'DONE_DEAL') {
      const value = Math.max(lead.budgetMin ?? 3_000_000, Math.round(((lead.budgetMin ?? 3e6) + this.rand() * ((lead.budgetMax ?? 5e6) - (lead.budgetMin ?? 3e6))) / 50_000) * 50_000);
      input.deal = { unit: `${this.pick(['A', 'B', 'C', 'D'])}${Math.floor(1 + this.rand() * 9)}-${Math.floor(100 + this.rand() * 800)}`, value, project: lead.project ?? undefined, developer: lead.developer ?? undefined };
      input.contractAttachmentIds = await this.contractPages(lead.holderUserId);
      this.stats.deals++;
      if (action === 'RESERVATION' && this.rand() < 0.5) next = (48 + this.rand() * 96) * 60;
    }
    await this.actions.recordAction(this.as(email), leadId, input);
    this.stats.actions++;
    if (next !== null) this.followUp(leadId, next);
  }

  /** The usual funnel: most go cold, some become meetings, a few become deals. */
  private nextAction(status: string, tries: number, cold: boolean): LeadAction | null {
    const r = this.rand();
    switch (status) {
      case 'NEW':
        if (cold) return r < 0.45 ? 'NOT_REACHABLE' : r < 0.7 ? 'NOT_INTERESTED' : r < 0.85 ? 'CALL_BACK' : 'INTERESTED';
        return r < 0.25 ? 'NOT_REACHABLE' : r < 0.5 ? 'CALL_BACK' : r < 0.9 ? 'INTERESTED' : 'NOT_INTERESTED';
      case 'NOT_REACHABLE':
        if (tries >= 3) return r < 0.4 ? 'NOT_INTERESTED' : null;
        return r < 0.35 ? 'NOT_REACHABLE' : r < 0.65 ? 'CALL_BACK' : 'INTERESTED';
      case 'CALL_BACK':
        return r < 0.6 ? 'INTERESTED' : r < 0.8 ? 'CALL_BACK' : 'NOT_INTERESTED';
      case 'INTERESTED':
        return r < 0.5 ? 'MEETING' : r < 0.7 ? 'CALL_BACK' : r < 0.85 ? null : 'NOT_INTERESTED';
      case 'MEETING':
        return r < 0.25 ? 'RESERVATION' : r < 0.35 ? 'DONE_DEAL' : r < 0.5 ? 'MEETING' : r < 0.65 ? 'INTERESTED' : r < 0.8 ? 'NOT_INTERESTED' : null;
      case 'RESERVATION':
        return r < 0.7 ? 'DONE_DEAL' : null;
      default:
        return null;
    }
  }

  /** Five placeholder contract pages, uploaded by the salesman as the deal form requires. */
  private async contractPages(userId: string) {
    const ids: string[] = [];
    for (let p = 1; p <= 5; p++) {
      const key = `${this.companyId}/contracts/demo-${leadKey(this.order)}-${p}`;
      const body = Buffer.from(demoPdf(`Demo contract page ${p}`));
      await this.storage.put(key, body, 'application/pdf');
      const [row] = await this.db
        .insert(attachments)
        .values({ companyId: this.companyId, storageKey: key, fileName: `contract-page-${p}.pdf`, mimeType: 'application/pdf', size: body.length, uploadedBy: userId })
        .returning({ id: attachments.id });
      ids.push(row.id);
    }
    return ids;
  }

  /** Finance works through the older deals: reviewed, collected, the odd cancellation. */
  private async financeReview() {
    const fin = this.actors.get('finance@nova.test');
    if (!fin) return;
    const rows = await this.db
      .select({ id: dealsTable.id, at: dealsTable.createdAt })
      .from(dealsTable)
      .where(eq(dealsTable.companyId, this.companyId));
    for (const d of rows) {
      const ageDays = (Date.now() - d.at.getTime()) / 86_400_000;
      const status: FinanceStatus | null = ageDays > 10 ? (this.rand() < 0.85 ? 'COLLECTED' : 'CANCELLED') : ageDays > 3 ? 'IN_REVIEW' : null;
      if (status) await this.deals.setStatus(fin, d.id, status);
    }
  }
}

// ---------- helpers ----------

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Midnight in Cairo (UTC+2) for the day that contains `t`. */
function startOfCairoDay(t: number) {
  const offset = 2 * 3600_000;
  return Math.floor((t + offset) / 86_400_000) * 86_400_000 - offset;
}

function leadKey(n: number) {
  return `${RealDate.now().toString(36)}${n.toString(36)}`;
}

/** A one-page PDF with a line of text. */
function demoPdf(text: string) {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}
