import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  INVENTORY_EDITORS,
  planInstallments,
  planProblem,
  type DealPlanChoice,
  type DealPlanDetail,
  type DealPlanInput,
  type DealPlanRow,
  type Page,
  type PaymentPlanInput,
  type PaymentPlanItem,
  type PlanChoices,
  type PlanStep,
} from '@nova/shared';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { keyset, type Key } from '../common/page';
import { businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, Tx } from '../database/db';
import { attachments, clients, dealInstallments, dealPaymentPlans, deals, leads, projectPaymentPlans, projects, properties, users } from '../database/schema';
import { AccessService } from '../leads/access.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';

type DealRow = typeof deals.$inferSelect;
type PlanRow = typeof projectPaymentPlans.$inferSelect;

const LIST_KEYS: Key[] = [
  { col: deals.createdAt, dir: 'desc', cast: 'timestamptz' },
  { col: deals.id, dir: 'desc', cast: 'uuid' },
];
const checker = alias(users, 'checker');
const item = (p: PlanRow): PaymentPlanItem => ({ id: p.id, projectId: p.projectId, name: p.name, active: p.active, steps: p.steps });

/**
 * Payment plans: what a project offers, and what each deal's client really signed.
 * Operations keep both; the salesman picks one with the deal; the accountant checks it against the contract.
 */
@Injectable()
export class PlansService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: AccessService,
    private readonly org: OrgService,
    private readonly notify: NotificationsService,
  ) {}

  private canEdit = (a: CompanyActor) => hasRole(a, ...INVENTORY_EDITORS);
  private assertEditor(a: CompanyActor) {
    if (!this.canEdit(a)) throw new ForbiddenException('Only Operations and management can change payment plans');
  }
  private assertSteps(steps: PlanStep[]) {
    const problem = planProblem(steps);
    if (problem) throw new BadRequestException({ code: 'PLAN_STEPS', message: problem === 'total' ? 'The payments must add up to 100%' : 'Each payment needs a percentage and either months or a date' });
  }

  // ---------- a project's plans ----------

  private async projectPlans(a: CompanyActor, projectId: string, activeOnly: boolean) {
    const rows = await this.db
      .select()
      .from(projectPaymentPlans)
      .where(and(eq(projectPaymentPlans.companyId, a.companyId), eq(projectPaymentPlans.projectId, projectId), activeOnly ? eq(projectPaymentPlans.active, true) : undefined))
      .orderBy(desc(projectPaymentPlans.active), asc(projectPaymentPlans.name));
    return rows.map(item);
  }

  /** Everyone sees the plans on offer; editors also see the ones turned off. */
  forProject(a: CompanyActor, projectId: string) {
    return this.projectPlans(a, projectId, !this.canEdit(a));
  }

  private async unique<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (e) {
      const err = e as { code?: string; cause?: { code?: string } };
      if ((err.cause?.code ?? err.code) === '23505') throw new ConflictException({ code: 'PLAN_NAME', message: 'This project already has a plan with this name' });
      throw e;
    }
  }

  async createProjectPlan(a: CompanyActor, projectId: string, input: PaymentPlanInput): Promise<PaymentPlanItem> {
    this.assertEditor(a);
    this.assertSteps(input.steps);
    const [p] = await this.db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.companyId, a.companyId)));
    if (!p) throw new NotFoundException('Project not found');
    const [row] = await this.unique(
      this.db
        .insert(projectPaymentPlans)
        .values({ companyId: a.companyId, projectId, name: input.name, active: input.active ?? true, steps: input.steps, updatedBy: a.userId })
        .returning(),
    );
    return item(row);
  }

  async updateProjectPlan(a: CompanyActor, id: string, input: PaymentPlanInput): Promise<PaymentPlanItem> {
    this.assertEditor(a);
    this.assertSteps(input.steps);
    const [row] = await this.unique(
      this.db
        .update(projectPaymentPlans)
        .set({ name: input.name, active: input.active, steps: input.steps, updatedBy: a.userId, updatedAt: new Date() })
        .where(and(eq(projectPaymentPlans.id, id), eq(projectPaymentPlans.companyId, a.companyId)))
        .returning(),
    );
    if (!row) throw new NotFoundException('Payment plan not found');
    return item(row);
  }

  // ---------- picking one with a deal ----------

  /** The plan in force on this lead's live reservation of the same unit. */
  private async reservedPlan(db: Db | Tx, companyId: string, leadId: string, propertyId: string, holderId?: string) {
    const [r] = await db
      .select({ plan: dealPaymentPlans })
      .from(dealPaymentPlans)
      .innerJoin(deals, eq(deals.id, dealPaymentPlans.dealId))
      .innerJoin(leads, eq(leads.id, deals.leadId))
      .where(
        and(
          eq(deals.companyId, companyId),
          eq(deals.leadId, leadId),
          eq(deals.propertyId, propertyId),
          eq(deals.kind, 'RESERVATION'),
          ne(deals.financeStatus, 'CANCELLED'),
          holderId ? eq(leads.holderUserId, holderId) : undefined,
        ),
      )
      .orderBy(desc(deals.createdAt), desc(dealPaymentPlans.version))
      .limit(1);
    return r?.plan ?? null;
  }

  async choices(a: CompanyActor, propertyId: string, leadId: string): Promise<PlanChoices> {
    const [u] = await this.db.select({ projectId: properties.projectId }).from(properties).where(and(eq(properties.id, propertyId), eq(properties.companyId, a.companyId)));
    if (!u) throw new NotFoundException('Property not found');
    const [plans, kept] = await Promise.all([this.projectPlans(a, u.projectId, true), this.reservedPlan(this.db, a.companyId, leadId, propertyId, a.userId)]);
    return { plans, reserved: kept ? { name: kept.name, contractDate: kept.contractDate } : null };
  }

  /**
   * Gives a new deal its plan: the one picked, or the one its reservation had. False when there is none, and Operations
   * has to add it; a missing plan never blocks a sale.
   */
  async forNewDeal(tx: Tx, a: CompanyActor, deal: DealRow, choice: DealPlanChoice | null): Promise<boolean> {
    if (choice?.planId) {
      const [plan] = await tx
        .select({ p: projectPaymentPlans })
        .from(projectPaymentPlans)
        .innerJoin(properties, eq(properties.projectId, projectPaymentPlans.projectId))
        .where(and(eq(projectPaymentPlans.id, choice.planId), eq(projectPaymentPlans.companyId, a.companyId), eq(projectPaymentPlans.active, true), deal.propertyId ? eq(properties.id, deal.propertyId) : sql`false`))
        .limit(1);
      if (!plan) throw new BadRequestException({ code: 'PLAN_GONE', message: 'This payment plan is no longer offered for this unit. Pick another one' });
      await this.addVersion(tx, deal, 1, { name: plan.p.name, contractDate: choice.contractDate ?? businessDay(), steps: plan.p.steps, sourcePlanId: plan.p.id, by: a.userId });
      return true;
    }
    const note = choice?.note?.trim() || null;
    if (!note && deal.kind === 'DONE_DEAL' && deal.propertyId) {
      const kept = await this.reservedPlan(tx, a.companyId, deal.leadId, deal.propertyId);
      if (kept) {
        await this.addVersion(tx, deal, 1, { name: kept.name, contractDate: choice?.contractDate ?? kept.contractDate, steps: kept.steps, sourcePlanId: kept.sourcePlanId, by: a.userId });
        return true;
      }
    }
    if (note) await tx.update(deals).set({ planNote: note }).where(eq(deals.id, deal.id));
    return false;
  }

  private async addVersion(
    tx: Tx,
    deal: DealRow,
    version: number,
    v: { name: string; contractDate: string; steps: PlanStep[]; sourcePlanId?: string | null; reason?: string | null; by: string },
  ) {
    const [plan] = await tx
      .insert(dealPaymentPlans)
      .values({ companyId: deal.companyId, dealId: deal.id, version, name: v.name, contractDate: v.contractDate, steps: v.steps, sourcePlanId: v.sourcePlanId ?? null, reason: v.reason ?? null, createdBy: v.by })
      .returning();
    await tx.insert(dealInstallments).values(planInstallments(deal.value, v.contractDate, v.steps).map((x) => ({ planId: plan.id, ...x })));
    await tx.update(deals).set({ planStatus: 'READY', planNote: null }).where(eq(deals.id, deal.id));
  }

  // ---------- Operations and the accountant ----------

  /** Deals and their plans, newest first. todo: only the ones waiting for Operations. */
  async list(a: CompanyActor, f: { todo: boolean; limit?: number; cursor?: string }): Promise<Page<DealPlanRow>> {
    this.assertEditor(a);
    const ks = keyset(LIST_KEYS, f, { c: a.companyId, todo: f.todo });
    const where: (SQL | undefined)[] = [eq(deals.companyId, a.companyId), ne(deals.financeStatus, 'CANCELLED'), f.todo ? inArray(deals.planStatus, ['MISSING', 'RETURNED']) : undefined, notReplaced, ks.where];
    const rows = await this.db
      .select({ ...ks.select, d: deals, clientName: clients.name, salesmanName: users.name })
      .from(deals)
      .innerJoin(clients, eq(clients.id, deals.clientId))
      .innerJoin(users, eq(users.id, deals.salesmanId))
      .where(and(...where))
      .orderBy(...ks.orderBy)
      .limit(ks.limit);
    return ks.page(rows, ({ d, clientName, salesmanName }) => ({
      dealId: d.id,
      kind: d.kind,
      clientName,
      salesmanName,
      unit: d.unit,
      project: d.project,
      status: d.planStatus,
      note: d.planNote,
      createdAt: d.createdAt.toISOString(),
    }));
  }

  async get(a: CompanyActor, dealId: string): Promise<DealPlanDetail> {
    const [r] = await this.db
      .select({ d: deals, clientName: clients.name, salesmanName: users.name, projectId: properties.projectId })
      .from(deals)
      .innerJoin(clients, eq(clients.id, deals.clientId))
      .innerJoin(users, eq(users.id, deals.salesmanId))
      .leftJoin(properties, eq(properties.id, deals.propertyId))
      .where(and(eq(deals.id, dealId), eq(deals.companyId, a.companyId)));
    if (!r || !this.access.canSeeDeal(a, r.d)) throw new NotFoundException('Deal not found');
    const { d } = r;
    const versions = await this.db
      .select({ p: dealPaymentPlans, byName: users.name, checkedByName: checker.name })
      .from(dealPaymentPlans)
      .innerJoin(users, eq(users.id, dealPaymentPlans.createdBy))
      .leftJoin(checker, eq(checker.id, dealPaymentPlans.checkedBy))
      .where(eq(dealPaymentPlans.dealId, dealId))
      .orderBy(desc(dealPaymentPlans.version));
    const [installments, pages] = await Promise.all([
      versions.length
        ? this.db.select().from(dealInstallments).where(inArray(dealInstallments.planId, versions.map((v) => v.p.id))).orderBy(dealInstallments.position)
        : [],
      this.db.select({ id: attachments.id, pageNo: attachments.pageNo }).from(attachments).where(and(eq(attachments.ownerType, 'deal'), eq(attachments.ownerId, dealId))).orderBy(attachments.pageNo),
    ]);
    const live = d.financeStatus !== 'CANCELLED';
    return {
      dealId: d.id,
      kind: d.kind,
      clientName: r.clientName,
      salesmanName: r.salesmanName,
      unit: d.unit,
      project: d.project,
      developer: d.developer,
      projectId: r.projectId,
      value: d.value,
      createdAt: d.createdAt.toISOString(),
      financeStatus: d.financeStatus,
      status: d.planStatus,
      note: d.planNote,
      versions: versions.map(({ p, byName, checkedByName }) => ({
        version: p.version,
        name: p.name,
        contractDate: p.contractDate,
        reason: p.reason,
        byName,
        at: p.createdAt.toISOString(),
        checkedByName,
        checkedAt: p.checkedAt?.toISOString() ?? null,
        steps: p.steps,
        installments: installments.filter((x) => x.planId === p.id).map((x) => ({ position: x.position, percent: x.percent, amount: x.amount, dueDate: x.dueDate })),
      })),
      contractPages: pages.map((p) => ({ id: p.id, pageNo: p.pageNo ?? 0 })),
      canEdit: live && this.canEdit(a),
      canCheck: live && hasRole(a, 'FINANCE') && d.planStatus === 'READY',
    };
  }

  /** The deal, locked, with its latest plan. Refuses when someone else changed the plan since it was opened. */
  private async lock(tx: Tx, a: CompanyActor, dealId: string, version: number) {
    const [d] = await tx.select().from(deals).where(and(eq(deals.id, dealId), eq(deals.companyId, a.companyId))).for('update');
    if (!d) throw new NotFoundException('Deal not found');
    if (d.financeStatus === 'CANCELLED') throw new ConflictException({ code: 'DEAL_CANCELLED', message: 'This deal was cancelled' });
    const [plan] = await tx.select().from(dealPaymentPlans).where(eq(dealPaymentPlans.dealId, dealId)).orderBy(desc(dealPaymentPlans.version)).limit(1);
    if ((plan?.version ?? 0) !== version) throw new ConflictException({ code: 'PLAN_CHANGED', message: 'Someone changed this plan after you opened it. Look at it again' });
    return { d, plan };
  }

  async set(a: CompanyActor, dealId: string, input: DealPlanInput): Promise<DealPlanDetail> {
    this.assertEditor(a);
    this.assertSteps(input.steps);
    const reason = input.reason?.trim() || null;
    const deal = await this.db.transaction(async (tx) => {
      const { d, plan } = await this.lock(tx, a, dealId, input.version);
      if (plan && !reason) throw new BadRequestException({ code: 'PLAN_REASON', message: 'Say why the plan is changing' });
      await this.addVersion(tx, d, input.version + 1, { name: input.name, contractDate: input.contractDate, steps: input.steps, reason, by: a.userId });
      return d;
    });
    const finance = (await this.org.membersByRole(a.companyId, ['FINANCE'])).map((m) => m.userId);
    await this.alert(a, deal, 'PLAN_READY', finance);
    return this.get(a, dealId);
  }

  /** The accountant compared the plan with the contract: right, or back to Operations with a note. */
  async check(a: CompanyActor, dealId: string, b: { version: number; ok: boolean; note?: string | null }): Promise<DealPlanDetail> {
    if (!hasRole(a, 'FINANCE')) throw new ForbiddenException('The accountant checks payment plans');
    const note = b.note?.trim() || null;
    if (!b.ok && !note) throw new BadRequestException({ code: 'PLAN_REASON', message: 'Say what is different in the contract' });
    await this.db.transaction(async (tx) => {
      const { d, plan } = await this.lock(tx, a, dealId, b.version);
      if (d.planStatus !== 'READY') throw new ConflictException({ code: 'PLAN_CHANGED', message: 'This plan was already checked' });
      if (b.ok) await tx.update(dealPaymentPlans).set({ checkedBy: a.userId, checkedAt: new Date() }).where(eq(dealPaymentPlans.id, plan.id));
      await tx.update(deals).set({ planStatus: b.ok ? 'CHECKED' : 'RETURNED', planNote: b.ok ? null : note }).where(eq(deals.id, dealId));
    });
    if (!b.ok) await this.askOperations(a, dealId, 'PLAN_RETURNED');
    return this.get(a, dealId);
  }

  // ---------- alerts ----------

  /** Operations add plans. A company without Operations people has its admin, then the GM, do it. */
  async askOperations(a: CompanyActor, dealId: string, type: 'PLAN_NEEDED' | 'PLAN_RETURNED') {
    const [d] = await this.db.select().from(deals).where(eq(deals.id, dealId));
    const people = await this.org.membersByRole(a.companyId, ['OPERATIONS', 'ADMIN', 'GM']);
    const first = (['OPERATIONS', 'ADMIN', 'GM'] as const).find((r) => people.some((p) => p.role === r));
    await this.alert(a, d, type, people.filter((p) => p.role === first).map((p) => p.userId));
  }

  private async alert(a: CompanyActor, d: DealRow, type: 'PLAN_NEEDED' | 'PLAN_RETURNED' | 'PLAN_READY', to: string[]) {
    if (!to.length) return;
    const [c] = await this.db.select({ name: clients.name }).from(clients).where(eq(clients.id, d.clientId));
    const words = {
      PLAN_NEEDED: ['Payment plan missing', `Unit ${d.unit}. Add the plan from the contract.`],
      PLAN_RETURNED: ['Payment plan doesn’t match the contract', `Unit ${d.unit}: ${d.planNote ?? ''}`],
      PLAN_READY: ['Check the payment plan', `Unit ${d.unit}. Compare it with the contract pages.`],
    }[type];
    await this.notify.send([...new Set(to)], {
      companyId: a.companyId,
      type,
      title: `${words[0]}: ${c?.name ?? ''}`,
      body: words[1],
      data: { client: c?.name ?? '', code: d.unit, by: a.name, reason: d.planNote ?? '', dealId: d.id },
    });
  }
}

/** A reservation whose unit this lead went on to buy: the done deal carries the plan from there. */
const notReplaced = sql`not (${deals.kind} = 'RESERVATION' and exists (select 1 from ${deals} later where later.lead_id = ${deals.leadId}
  and later.property_id = ${deals.propertyId} and later.kind = 'DONE_DEAL' and later.finance_status <> 'CANCELLED'))`;
