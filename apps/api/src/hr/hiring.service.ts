import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import {
  CANDIDATE_STAGES,
  INTERVIEW_GAP_MINUTES,
  LIVE_STAGES,
  monthsAfter,
  phoneKey,
  TRIAL_MONTHS,
  type CandidateDetail,
  type CandidateInput,
  type CandidateItem,
  type CandidateStage,
  type EmployeeInput,
  type FriendInput,
  type HiringBoard,
  type InterviewInput,
  type InterviewItem,
  type OfferInput,
  type OfferItem,
  type Opening,
  type OpeningDetail,
  type OpeningInput,
  type OwnHiring,
  type OwnInterview,
  type PersonRef,
  type Verdict,
} from '@nova/shared';
import { StorageService } from '../attachments/storage.service';
import { hasRole } from '../auth/actor';
import type { CompanyActor } from '../auth/decorators';
import { addDays, businessDay } from '../common/time';
import { DB } from '../common/tokens';
import type { Db, DbOrTx, Tx } from '../database/db';
import { candidateNotes, candidates, employeeDocuments, employeeEvents, employees, employeeSalaries, interviews, jobOffers, jobOpenings, leaveRequests, memberships, orgUnits, users } from '../database/schema';
import { OrgService } from '../org/org.service';
import { EmployeesService } from './employees.service';
import { hrRefuse } from './hr.errors';
import { LeavingReminders } from './leaving-reminders.service';

type OpeningRow = typeof jobOpenings.$inferSelect;
type Candidate = typeof candidates.$inferSelect;
export type Upload = { buffer: Buffer; originalname: string; mimetype: string; size: number };
/** Answered interviews stay on the interviewer's page this long. */
const ANSWERED_DAYS = 14;

/** Hiring: jobs the CEO agreed to, the people who apply, interviews with colleagues, and the offer that becomes an employee file. */
@Injectable()
export class HiringService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly org: OrgService,
    private readonly storage: StorageService,
    private readonly files: EmployeesService,
    private readonly tells: LeavingReminders,
  ) {}

  private readonly hr = (a: CompanyActor) => hasRole(a, 'HR', 'CEO');

  // ---------- jobs ----------

  private async openings(where: SQL | undefined, pay: boolean): Promise<Opening[]> {
    const rows = await this.db
      .select({ o: jobOpenings, by: users.name, unit: orgUnits.name })
      .from(jobOpenings)
      .innerJoin(users, eq(users.id, jobOpenings.askedBy))
      .leftJoin(orgUnits, eq(orgUnits.id, jobOpenings.orgUnitId))
      .where(where)
      .orderBy(sql`array_position(array['ASKED','OPEN','FILLED','CLOSED','REFUSED'], ${jobOpenings.status})`, desc(jobOpenings.createdAt))
      .limit(200);
    const counts = rows.length
      ? await this.db
          .select({ openingId: candidates.openingId, stage: candidates.stage, n: sql<number>`count(*)::int` })
          .from(candidates)
          .where(inArray(candidates.openingId, rows.map((r) => r.o.id)))
          .groupBy(candidates.openingId, candidates.stage)
      : [];
    return rows.map(({ o, by, unit }) => ({
      id: o.id,
      title: o.title,
      unit,
      wanted: o.wanted,
      reason: o.reason,
      status: o.status,
      askedBy: { id: o.askedBy, name: by },
      askedAt: o.createdAt.toISOString(),
      note: o.note,
      salaryFrom: pay ? o.salaryFrom : null,
      salaryTo: pay ? o.salaryTo : null,
      stages: Object.fromEntries(CANDIDATE_STAGES.map((s) => [s, counts.find((c) => c.openingId === o.id && c.stage === s)?.n ?? 0])) as Record<CandidateStage, number>,
    }));
  }

  /** HR and the CEO see every job. Managers see how far the ones they asked for are. */
  async board(a: CompanyActor): Promise<HiringBoard> {
    const hr = this.hr(a);
    const [openings, units, offers] = await Promise.all([
      this.openings(and(eq(jobOpenings.companyId, a.companyId), hr ? undefined : eq(jobOpenings.askedBy, a.userId)), hr),
      this.db.select({ id: orgUnits.id, name: orgUnits.name }).from(orgUnits).where(eq(orgUnits.companyId, a.companyId)).orderBy(asc(orgUnits.name)),
      hr
        ? this.db
            .select({ candidateId: candidates.id, name: candidates.name, title: jobOffers.jobTitle, salary: jobOffers.salary, allowances: jobOffers.allowances, by: users.id, byName: users.name })
            .from(jobOffers)
            .innerJoin(candidates, eq(candidates.id, jobOffers.candidateId))
            .innerJoin(users, eq(users.id, jobOffers.askedBy))
            .where(and(eq(jobOffers.companyId, a.companyId), eq(jobOffers.status, 'PENDING')))
            .orderBy(asc(jobOffers.createdAt))
        : [],
    ]);
    return { openings, units, offers: offers.map(({ by, byName, ...o }) => ({ ...o, askedBy: { id: by, name: byName } })) };
  }

  private async opening(db: DbOrTx, a: CompanyActor, id: string, lock = false): Promise<OpeningRow> {
    const q = db.select().from(jobOpenings).where(and(eq(jobOpenings.id, id), eq(jobOpenings.companyId, a.companyId)));
    const [o] = lock ? await q.for('update') : await q;
    if (!o) throw new NotFoundException('Job not found');
    return o;
  }

  async ask(a: CompanyActor, b: OpeningInput): Promise<{ id: string }> {
    if (b.orgUnitId) {
      const [u] = await this.db.select({ id: orgUnits.id }).from(orgUnits).where(and(eq(orgUnits.id, b.orgUnitId), eq(orgUnits.companyId, a.companyId)));
      if (!u) throw new NotFoundException('Unit not found');
    }
    const ceo = hasRole(a, 'CEO');
    const [o] = await this.db
      .insert(jobOpenings)
      .values({
        companyId: a.companyId,
        title: b.title,
        orgUnitId: b.orgUnitId ?? null,
        wanted: b.wanted,
        reason: b.reason,
        salaryFrom: this.hr(a) ? (b.salaryFrom ?? null) : null,
        salaryTo: this.hr(a) ? (b.salaryTo ?? null) : null,
        askedBy: a.userId,
        ...(ceo ? { status: 'OPEN' as const, decidedBy: a.userId, decidedAt: new Date() } : { status: 'ASKED' as const }),
      })
      .returning({ id: jobOpenings.id });
    const facts = { hiring: true, job: b.title, by: a.name, reason: b.reason };
    if (!ceo) await this.tells.tell(a.companyId, await this.org.ceoIds(), a.userId, 'HIRE_ASKED', `Hire for ${b.title}?`, b.reason, facts);
    else await this.tells.tell(a.companyId, await this.tells.hr(a.companyId, a.userId), a.userId, 'HIRE_APPROVED', `Start hiring: ${b.title}`, '', { ...facts, openingId: o.id });
    return o;
  }

  async decide(a: CompanyActor, id: string, approve: boolean, note: string | null) {
    const o = await this.db.transaction(async (tx) => {
      const o = await this.opening(tx, a, id, true);
      if (o.status !== 'ASKED') hrRefuse('OPENING_MOVED');
      await tx.update(jobOpenings).set({ status: approve ? 'OPEN' : 'REFUSED', decidedBy: a.userId, decidedAt: new Date(), note }).where(eq(jobOpenings.id, id));
      return o;
    });
    const facts = { hiring: true, job: o.title, by: a.name, reason: note };
    // HR starts looking, whoever asked.
    if (approve) await this.tells.tell(a.companyId, [o.askedBy, ...(await this.tells.hr(a.companyId, a.userId))], a.userId, 'HIRE_APPROVED', `Start hiring: ${o.title}`, note ?? '', { ...facts, openingId: id });
    else await this.tells.tell(a.companyId, [o.askedBy], a.userId, 'HIRE_REFUSED', `Not hiring now: ${o.title}`, note ?? '', facts);
    return { ok: true };
  }

  /** Stops looking. HR can, and whoever asked for it. */
  async close(a: CompanyActor, id: string, note: string | null) {
    await this.db.transaction(async (tx) => {
      const o = await this.opening(tx, a, id, true);
      if (!this.hr(a) && o.askedBy !== a.userId) throw new ForbiddenException('Only HR or whoever asked can close this job');
      if (o.status !== 'OPEN' && o.status !== 'ASKED') hrRefuse('OPENING_MOVED');
      const [offer] = await tx
        .select({ id: jobOffers.id })
        .from(jobOffers)
        .innerJoin(candidates, eq(candidates.id, jobOffers.candidateId))
        .where(and(eq(candidates.openingId, id), inArray(jobOffers.status, ['PENDING', 'APPROVED'])));
      // Nobody is left with an offer for a job that is gone.
      if (offer) hrRefuse('OFFER_WAITING');
      await tx.update(jobOpenings).set({ status: 'CLOSED', note }).where(eq(jobOpenings.id, id));
    });
    return { ok: true };
  }

  async one(a: CompanyActor, id: string): Promise<OpeningDetail> {
    const [o] = await this.openings(and(eq(jobOpenings.id, id), eq(jobOpenings.companyId, a.companyId)), true);
    if (!o) throw new NotFoundException('Job not found');
    return { ...o, candidates: await this.list(eq(candidates.openingId, id)) };
  }

  // ---------- candidates ----------

  private async list(where: SQL | undefined): Promise<CandidateItem[]> {
    const rows = await this.db
      .select({
        c: candidates,
        by: users.name,
        at: sql<string | null>`(select to_char(coalesce(min(i.at) filter (where i.at > ${new Date().toISOString()}::timestamptz), max(i.at)) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') from interviews i where i.candidate_id = ${candidates.id} and i.cancelled_at is null)`,
        verdicts: sql<Verdict[]>`coalesce((select array_agg(i.verdict order by i.at) from interviews i where i.candidate_id = ${candidates.id} and i.verdict is not null), '{}')`,
      })
      .from(candidates)
      .leftJoin(users, eq(users.id, candidates.referredBy))
      .where(where)
      .orderBy(sql`array_position(array['OFFER','INTERVIEW','NEW','HIRED','REJECTED','WITHDREW'], ${candidates.stage})`, desc(candidates.createdAt))
      .limit(500);
    return rows.map(({ c, by, at, verdicts }) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      source: c.source,
      referredBy: c.referredBy ? { id: c.referredBy, name: by ?? '' } : null,
      stage: c.stage,
      hasCv: !!c.cvKey,
      addedAt: c.createdAt.toISOString(),
      interviewAt: at,
      verdicts,
    }));
  }

  private async find(db: DbOrTx, a: CompanyActor, id: string, lock = false): Promise<Candidate> {
    const q = db.select().from(candidates).where(and(eq(candidates.id, id), eq(candidates.companyId, a.companyId)));
    const [c] = lock ? await q.for('update') : await q;
    if (!c) throw new NotFoundException('Candidate not found');
    return c;
  }
  /** A candidate still in the running, held until the change is saved. */
  private async live(tx: Tx, a: CompanyActor, id: string): Promise<Candidate> {
    const c = await this.find(tx, a, id, true);
    if (!LIVE_STAGES.includes(c.stage)) hrRefuse('CANDIDATE_MOVED');
    return c;
  }

  async candidate(a: CompanyActor, id: string): Promise<CandidateDetail> {
    const c = await this.find(this.db, a, id);
    const [[item], opening, held, notes, offers, before, [file]] = await Promise.all([
      this.list(eq(candidates.id, id)),
      this.opening(this.db, a, c.openingId),
      this.db.select({ i: interviews, name: users.name }).from(interviews).innerJoin(users, eq(users.id, interviews.interviewerId)).where(eq(interviews.candidateId, id)).orderBy(desc(interviews.at)),
      this.db.select({ n: candidateNotes, name: users.name }).from(candidateNotes).innerJoin(users, eq(users.id, candidateNotes.addedBy)).where(eq(candidateNotes.candidateId, id)).orderBy(desc(candidateNotes.createdAt)),
      this.offers(id),
      this.db
        .select({ candidateId: candidates.id, title: jobOpenings.title, stage: candidates.stage, at: candidates.createdAt })
        .from(candidates)
        .innerJoin(jobOpenings, eq(jobOpenings.id, candidates.openingId))
        .where(and(eq(candidates.companyId, a.companyId), eq(candidates.phoneKey, c.phoneKey), ne(candidates.id, id)))
        .orderBy(desc(candidates.createdAt)),
      this.db.select({ id: employees.id, name: employees.name, leftOn: employees.leftOn }).from(employees).where(this.sameFile(a, c)).limit(1),
    ]);
    return {
      ...item,
      email: c.email,
      expects: c.expects,
      cvName: c.cvName,
      endNote: c.endNote,
      opening: { id: opening.id, title: opening.title, status: opening.status },
      employeeId: c.employeeId,
      interviews: held.map(({ i, name }): InterviewItem => ({ id: i.id, interviewer: { id: i.interviewerId, name }, at: i.at.toISOString(), place: i.place, cancelled: !!i.cancelledAt, verdict: i.verdict, feedback: i.feedback })),
      offers,
      notes: notes.map(({ n, name }) => ({ id: n.id, text: n.text, by: { id: n.addedBy, name }, at: n.createdAt.toISOString() })),
      before: before.map((b) => ({ ...b, at: b.at.toISOString() })),
      file: c.employeeId ? null : (file ?? null),
    };
  }

  /** An employee file with the same phone, whether they still work here or not. */
  private sameFile(a: CompanyActor, c: Pick<Candidate, 'phoneKey'>) {
    return and(eq(employees.companyId, a.companyId), sql`right(regexp_replace(${employees.phone}, '\\D', '', 'g'), 10) = ${c.phoneKey}`);
  }

  private async offers(candidateId: string): Promise<OfferItem[]> {
    const decider = this.db.select({ id: users.id, name: users.name }).from(users).as('decider');
    const rows = await this.db
      .select({ o: jobOffers, by: users.name, judge: decider.name })
      .from(jobOffers)
      .innerJoin(users, eq(users.id, jobOffers.askedBy))
      .leftJoin(decider, eq(decider.id, jobOffers.decidedBy))
      .where(eq(jobOffers.candidateId, candidateId))
      .orderBy(desc(jobOffers.createdAt));
    return rows.map(({ o, by, judge }) => ({
      id: o.id,
      jobTitle: o.jobTitle,
      salary: o.salary,
      allowances: o.allowances,
      startsOn: o.startsOn,
      contractKind: o.contractKind,
      contractEnd: o.contractEnd,
      status: o.status,
      askedBy: { id: o.askedBy, name: by },
      decidedBy: o.decidedBy ? { id: o.decidedBy, name: judge ?? '' } : null,
      note: o.note,
      at: o.createdAt.toISOString(),
    }));
  }

  private async store(a: CompanyActor, file: Upload | undefined) {
    if (!file) return {};
    const cvKey = `${a.companyId}/candidates/${randomUUID()}`;
    await this.storage.put(cvKey, file.buffer, file.mimetype);
    // Multer reads the name as latin1, which breaks Arabic names.
    return { cvKey, cvName: Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200), cvType: file.mimetype, cvSize: file.size };
  }

  private async insert(a: CompanyActor, openingId: string, b: CandidateInput & { note?: string | null }, file: Upload | undefined, referredBy: string | null) {
    const o = await this.opening(this.db, a, openingId);
    const key = phoneKey(b.phone);
    const taken = async (db: DbOrTx) => {
      const [t] = await db.select({ id: candidates.id }).from(candidates).where(and(eq(candidates.openingId, openingId), eq(candidates.phoneKey, key)));
      if (t) hrRefuse('CANDIDATE_TAKEN');
    };
    await taken(this.db);
    const cv = await this.store(a, file);
    const id = await this.db.transaction(async (tx) => {
      if ((await this.opening(tx, a, openingId, true)).status !== 'OPEN') hrRefuse('OPENING_MOVED');
      await taken(tx);
      const [c] = await tx
        .insert(candidates)
        .values({ companyId: a.companyId, openingId, name: b.name, phone: b.phone, phoneKey: key, email: b.email ?? null, source: b.source, expects: b.expects ?? null, referredBy, addedBy: a.userId, ...cv })
        .returning({ id: candidates.id });
      if (b.note) await tx.insert(candidateNotes).values({ candidateId: c.id, text: b.note, addedBy: a.userId });
      return c.id;
    });
    return { id, job: o.title };
  }

  async add(a: CompanyActor, openingId: string, b: CandidateInput, file?: Upload): Promise<{ id: string }> {
    const { id } = await this.insert(a, openingId, b, file, null);
    return { id };
  }

  async update(a: CompanyActor, id: string, b: Partial<CandidateInput>) {
    await this.db.transaction(async (tx) => {
      const c = await this.live(tx, a, id);
      const key = b.phone ? phoneKey(b.phone) : c.phoneKey;
      if (key !== c.phoneKey) {
        const [t] = await tx.select({ id: candidates.id }).from(candidates).where(and(eq(candidates.openingId, c.openingId), eq(candidates.phoneKey, key)));
        if (t) hrRefuse('CANDIDATE_TAKEN');
      }
      await tx.update(candidates).set({ ...b, phoneKey: key }).where(eq(candidates.id, id));
    });
    return this.candidate(a, id);
  }

  async setCv(a: CompanyActor, id: string, file: Upload) {
    const c = await this.find(this.db, a, id);
    if (!LIVE_STAGES.includes(c.stage)) hrRefuse('CANDIDATE_MOVED');
    await this.db.update(candidates).set(await this.store(a, file)).where(eq(candidates.id, id));
    if (c.cvKey) await this.storage.remove(c.cvKey);
    return this.candidate(a, id);
  }

  async cvUrl(a: CompanyActor, id: string) {
    const c = await this.find(this.db, a, id);
    if (!c.cvKey) throw new NotFoundException('No CV');
    return { url: await this.storage.signedUrl(c.cvKey, c.cvName ?? 'cv') };
  }

  async note(a: CompanyActor, id: string, text: string) {
    await this.find(this.db, a, id);
    await this.db.insert(candidateNotes).values({ candidateId: id, text, addedBy: a.userId });
    return this.candidate(a, id);
  }

  /** Not chosen, or no longer interested. Their interviews and offer end with it. */
  async end(a: CompanyActor, id: string, stage: 'REJECTED' | 'WITHDREW', note: string | null) {
    const off = await this.db.transaction(async (tx) => {
      await this.live(tx, a, id);
      await tx.update(candidates).set({ stage, endNote: note }).where(eq(candidates.id, id));
      await tx.update(jobOffers).set({ status: 'CANCELLED' }).where(and(eq(jobOffers.candidateId, id), inArray(jobOffers.status, ['PENDING', 'APPROVED'])));
      return this.drop(tx, eq(interviews.candidateId, id));
    });
    await this.tellOff(a, id, off);
    return this.candidate(a, id);
  }

  async reopen(a: CompanyActor, id: string) {
    await this.db.transaction(async (tx) => {
      const c = await this.find(tx, a, id, true);
      if (c.stage !== 'REJECTED' && c.stage !== 'WITHDREW') hrRefuse('CANDIDATE_MOVED');
      if ((await this.opening(tx, a, c.openingId)).status !== 'OPEN') hrRefuse('OPENING_MOVED');
      const [met] = await tx.select({ id: interviews.id }).from(interviews).where(and(eq(interviews.candidateId, id), isNull(interviews.cancelledAt))).limit(1);
      await tx.update(candidates).set({ stage: met ? 'INTERVIEW' : 'NEW', endNote: null }).where(eq(candidates.id, id));
    });
    return this.candidate(a, id);
  }

  /** Forgets someone entirely, their CV too, when they ask for it. Not once they work here. */
  async remove(a: CompanyActor, id: string) {
    const { c, off } = await this.db.transaction(async (tx) => {
      const c = await this.find(tx, a, id, true);
      if (c.stage === 'HIRED') hrRefuse('CANDIDATE_MOVED');
      const off = await this.drop(tx, eq(interviews.candidateId, id));
      await tx.delete(candidates).where(eq(candidates.id, id));
      return { c, off };
    });
    await this.tellOff(a, id, off, c.name);
    if (c.cvKey) await this.storage.remove(c.cvKey);
    return { ok: true };
  }

  // ---------- interviews ----------

  /** Anyone who works here can hold an interview. */
  async interviewers(a: CompanyActor): Promise<PersonRef[]> {
    const rows = await this.db
      .selectDistinct({ id: users.id, name: users.name })
      .from(users)
      .leftJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.companyId, a.companyId), eq(memberships.isActive, true)))
      .where(and(eq(users.isActive, true), sql`(${memberships.id} is not null or ${users.groupRole} = 'CEO')`))
      .orderBy(asc(users.name));
    return rows;
  }

  private async free(tx: Tx, a: CompanyActor, userId: string, at: Date) {
    const day = businessDay(at);
    const [away] = await tx
      .select({ id: leaveRequests.id })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .where(and(eq(employees.userId, userId), eq(leaveRequests.companyId, a.companyId), eq(leaveRequests.status, 'APPROVED'), sql`${leaveRequests.kind} not in ('HOURS', 'AWAY')`, sql`${day}::date between ${leaveRequests.fromDay} and ${leaveRequests.toDay}`))
      .limit(1);
    if (away) hrRefuse('INTERVIEW_AWAY');
    const gap = sql`interval '1 minute' * ${INTERVIEW_GAP_MINUTES}`;
    const when = sql`${at.toISOString()}::timestamptz`;
    // A client meeting counts until something else is recorded with that client.
    const { rows } = await tx.execute(sql`
      select 1 from interviews i where i.interviewer_id = ${userId} and i.cancelled_at is null and i.at > ${when} - ${gap} and i.at < ${when} + ${gap}
      union all
      select 1 from lead_actions x where x.user_id = ${userId} and x.meeting_at > ${when} - ${gap} and x.meeting_at < ${when} + ${gap}
         and not exists (select 1 from lead_actions y where y.lead_id = x.lead_id and y.created_at > x.created_at)
      limit 1`);
    if (rows.length) hrRefuse('INTERVIEW_BUSY');
  }

  async book(a: CompanyActor, id: string, b: InterviewInput) {
    if (!(await this.interviewers(a)).some((p) => p.id === b.interviewerId)) throw new NotFoundException('Interviewer not found');
    const at = new Date(b.at);
    if (at.getTime() < Date.now()) hrRefuse('DATES');
    const { c, o, made } = await this.db.transaction(async (tx) => {
      const c = await this.live(tx, a, id);
      const o = await this.opening(tx, a, c.openingId);
      if (o.status !== 'OPEN') hrRefuse('OPENING_MOVED');
      await tx.select({ id: users.id }).from(users).where(eq(users.id, b.interviewerId)).for('update');
      await this.free(tx, a, b.interviewerId, at);
      const [made] = await tx.insert(interviews).values({ companyId: a.companyId, candidateId: id, interviewerId: b.interviewerId, at, place: b.place, bookedBy: a.userId }).returning({ id: interviews.id });
      if (c.stage === 'NEW') await tx.update(candidates).set({ stage: 'INTERVIEW' }).where(eq(candidates.id, id));
      return { c, o, made };
    });
    await this.tells.tell(a.companyId, [b.interviewerId], a.userId, 'INTERVIEW_SET', `Interview ${c.name}`, o.title, { interview: made.id, name: c.name, job: o.title, meetingAt: at.toISOString(), room: b.place, by: a.name });
    return this.candidate(a, id);
  }

  private async drop(tx: Tx, where: SQL) {
    return tx
      .update(interviews)
      .set({ cancelledAt: new Date() })
      .where(and(where, isNull(interviews.cancelledAt), isNull(interviews.verdict)))
      .returning({ userId: interviews.interviewerId, at: interviews.at });
  }
  private async tellOff(a: CompanyActor, candidateId: string, off: Array<{ userId: string; at: Date }>, name?: string) {
    const who = name ?? (off.length ? (await this.find(this.db, a, candidateId)).name : '');
    for (const o of off.filter((x) => x.at > new Date())) await this.tells.tell(a.companyId, [o.userId], a.userId, 'INTERVIEW_OFF', `The interview with ${who} is off`, '', { interview: true, name: who, meetingAt: o.at.toISOString(), by: a.name });
  }

  async cancelInterview(a: CompanyActor, id: string) {
    const [i] = await this.db.select({ candidateId: interviews.candidateId }).from(interviews).where(and(eq(interviews.id, id), eq(interviews.companyId, a.companyId)));
    if (!i) throw new NotFoundException('Interview not found');
    const off = await this.db.transaction((tx) => this.drop(tx, eq(interviews.id, id)));
    if (!off.length) hrRefuse('INTERVIEW_MOVED');
    await this.tellOff(a, i.candidateId, off);
    return this.candidate(a, i.candidateId);
  }

  /** What the interviewer thinks. Only theirs to say, and once. */
  async answer(a: CompanyActor, id: string, b: { verdict: Verdict; feedback: string }): Promise<OwnHiring> {
    const [i] = await this.db
      .update(interviews)
      .set({ ...b, answeredAt: new Date() })
      .where(and(eq(interviews.id, id), eq(interviews.companyId, a.companyId), eq(interviews.interviewerId, a.userId), isNull(interviews.cancelledAt), isNull(interviews.verdict), sql`${interviews.at} <= ${new Date().toISOString()}::timestamptz`))
      .returning();
    if (!i) hrRefuse('INTERVIEW_MOVED');
    const c = await this.find(this.db, a, i.candidateId);
    await this.tells.tell(a.companyId, [i.bookedBy], a.userId, 'INTERVIEW_ANSWERED', `${a.name} met ${c.name}`, b.feedback, { candidateId: c.id, name: c.name, by: a.name, verdict: b.verdict, reason: b.feedback });
    return this.own(a);
  }

  // ---------- the offer ----------

  async offer(a: CompanyActor, id: string, b: OfferInput) {
    if (b.startsOn < addDays(businessDay(), -31) || (b.contractKind === 'FIXED' ? !b.contractEnd || b.contractEnd <= b.startsOn : !!b.contractEnd)) hrRefuse('DATES');
    const ceo = hasRole(a, 'CEO');
    const c = await this.db.transaction(async (tx) => {
      const c = await this.live(tx, a, id);
      if ((await this.opening(tx, a, c.openingId)).status !== 'OPEN') hrRefuse('OPENING_MOVED');
      const [waiting] = await tx.select({ id: jobOffers.id }).from(jobOffers).where(and(eq(jobOffers.candidateId, id), inArray(jobOffers.status, ['PENDING', 'APPROVED'])));
      if (waiting) hrRefuse('OFFER_WAITING');
      await tx.insert(jobOffers).values({ ...b, contractEnd: b.contractEnd ?? null, companyId: a.companyId, candidateId: id, askedBy: a.userId, ...(ceo ? { status: 'APPROVED' as const, decidedBy: a.userId, decidedAt: new Date() } : { status: 'PENDING' as const }) });
      await tx.update(candidates).set({ stage: 'OFFER' }).where(eq(candidates.id, id));
      return c;
    });
    if (!ceo) await this.tells.tell(a.companyId, await this.org.ceoIds(), a.userId, 'OFFER_ASKED', `An offer to approve: ${c.name}`, b.jobTitle, { candidateId: id, name: c.name, job: b.jobTitle, amount: b.salary + b.allowances, by: a.name });
    return this.candidate(a, id);
  }

  private async liveOffer(tx: Tx, a: CompanyActor, id: string, status: 'PENDING' | 'APPROVED') {
    const c = await this.live(tx, a, id);
    const [o] = await tx.select().from(jobOffers).where(and(eq(jobOffers.candidateId, id), eq(jobOffers.status, status)));
    if (!o) hrRefuse('OFFER_MOVED');
    return { c, o };
  }
  /** Without an offer the candidate is back among those being interviewed. */
  private async back(tx: Tx, id: string) {
    await tx.update(candidates).set({ stage: 'INTERVIEW' }).where(eq(candidates.id, id));
  }

  async decideOffer(a: CompanyActor, id: string, approve: boolean, note: string | null) {
    const { c, o } = await this.db.transaction(async (tx) => {
      const x = await this.liveOffer(tx, a, id, 'PENDING');
      await tx.update(jobOffers).set({ status: approve ? 'APPROVED' : 'REFUSED', decidedBy: a.userId, decidedAt: new Date(), note }).where(eq(jobOffers.id, x.o.id));
      if (!approve) await this.back(tx, id);
      return x;
    });
    await this.tells.tell(a.companyId, [o.askedBy], a.userId, approve ? 'OFFER_APPROVED' : 'OFFER_REFUSED', `The offer for ${c.name} was ${approve ? 'approved' : 'not approved'}`, note ?? '', { candidateId: id, name: c.name, by: a.name, reason: note });
    return this.candidate(a, id);
  }

  /** HR takes an offer back before the candidate answered it, or the candidate said no. */
  async endOffer(a: CompanyActor, id: string, status: 'DECLINED' | 'CANCELLED', note: string | null) {
    await this.db.transaction(async (tx) => {
      await this.live(tx, a, id);
      const [o] = await tx
        .update(jobOffers)
        .set({ status, ...(note ? { note } : {}) })
        .where(and(eq(jobOffers.candidateId, id), status === 'DECLINED' ? eq(jobOffers.status, 'APPROVED') : inArray(jobOffers.status, ['PENDING', 'APPROVED'])))
        .returning({ id: jobOffers.id });
      if (!o) hrRefuse('OFFER_MOVED');
      await this.back(tx, id);
    });
    return this.candidate(a, id);
  }

  /**
   * They said yes: the candidate becomes an employee file with the salary the CEO approved and their CV among the papers.
   * A login and a place in the org chart come next, on the list of people joining.
   */
  async hire(a: CompanyActor, id: string): Promise<{ employeeId: string }> {
    const { file, c, title } = await this.db.transaction(async (tx) => {
      const { c, o } = await this.liveOffer(tx, a, id, 'APPROVED');
      const opening = await this.opening(tx, a, c.openingId, true);
      if (opening.status !== 'OPEN') hrRefuse('OPENING_MOVED');
      const [known] = await tx.select({ id: employees.id }).from(employees).where(this.sameFile(a, c)).limit(1);
      if (known) hrRefuse('CANDIDATE_KNOWN');
      const file: EmployeeInput = {
        name: c.name,
        phone: c.phone,
        jobTitle: o.jobTitle,
        startDate: o.startsOn,
        contractKind: o.contractKind,
        contractEnd: o.contractEnd,
        // The longest trial the law allows, unless the contract is shorter. HR changes it on the file.
        trialEnd: [addDays(monthsAfter(o.startsOn, TRIAL_MONTHS), -1), ...(o.contractEnd ? [o.contractEnd] : [])].sort()[0],
      };
      const e = await this.files.make(tx, a, file);
      await tx.insert(employeeSalaries).values({ companyId: a.companyId, employeeId: e.id, salary: o.salary, allowances: o.allowances, startsOn: o.startsOn, status: 'APPROVED', askedBy: o.askedBy, decidedBy: o.decidedBy, decidedAt: o.decidedAt });
      await tx.insert(employeeEvents).values({ companyId: a.companyId, employeeId: e.id, type: 'SALARY_APPROVED', actorId: o.decidedBy, data: { salary: o.salary, allowances: o.allowances, day: o.startsOn } });
      if (c.cvKey) await tx.insert(employeeDocuments).values({ companyId: a.companyId, employeeId: e.id, kind: 'CV', storageKey: c.cvKey, fileName: c.cvName!, mimeType: c.cvType!, size: c.cvSize!, uploadedBy: a.userId });
      await tx.update(jobOffers).set({ status: 'ACCEPTED' }).where(eq(jobOffers.id, o.id));
      await tx.update(candidates).set({ stage: 'HIRED', employeeId: e.id }).where(eq(candidates.id, id));
      await this.drop(tx, eq(interviews.candidateId, id));
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(candidates).where(and(eq(candidates.openingId, c.openingId), eq(candidates.stage, 'HIRED')));
      if (n >= opening.wanted) await tx.update(jobOpenings).set({ status: 'FILLED' }).where(eq(jobOpenings.id, opening.id));
      return { file: { ...file, id: e.id }, c, title: opening.title };
    });
    await this.files.announce(a, file);
    await this.tells.tell(a.companyId, [c.referredBy], a.userId, 'FRIEND_HIRED', `${c.name} is joining`, title, { myWork: true, name: c.name, job: title });
    return { employeeId: file.id };
  }

  // ---------- everyone ----------

  async own(a: CompanyActor): Promise<OwnHiring> {
    const since = addDays(businessDay(), -ANSWERED_DAYS);
    const [jobs, friends, held] = await Promise.all([
      this.db
        .select({ id: jobOpenings.id, title: jobOpenings.title, unit: orgUnits.name })
        .from(jobOpenings)
        .leftJoin(orgUnits, eq(orgUnits.id, jobOpenings.orgUnitId))
        .where(and(eq(jobOpenings.companyId, a.companyId), eq(jobOpenings.status, 'OPEN')))
        .orderBy(desc(jobOpenings.createdAt)),
      this.db
        .select({ id: candidates.id, name: candidates.name, title: jobOpenings.title, stage: candidates.stage, at: candidates.createdAt })
        .from(candidates)
        .innerJoin(jobOpenings, eq(jobOpenings.id, candidates.openingId))
        .where(and(eq(candidates.companyId, a.companyId), eq(candidates.referredBy, a.userId)))
        .orderBy(desc(candidates.createdAt))
        .limit(50),
      this.db
        .select({ i: interviews, name: candidates.name, cv: candidates.cvKey, title: jobOpenings.title })
        .from(interviews)
        .innerJoin(candidates, eq(candidates.id, interviews.candidateId))
        .innerJoin(jobOpenings, eq(jobOpenings.id, candidates.openingId))
        .where(and(eq(interviews.companyId, a.companyId), eq(interviews.interviewerId, a.userId), isNull(interviews.cancelledAt), sql`(${interviews.verdict} is null or ${interviews.at} >= ${since}::date)`))
        .orderBy(sql`${interviews.verdict} is not null`, asc(interviews.at)),
    ]);
    return {
      jobs,
      friends: friends.map((f) => ({ ...f, at: f.at.toISOString() })),
      interviews: held.map(({ i, name, cv, title }): OwnInterview => ({ id: i.id, name, title, at: i.at.toISOString(), place: i.place, hasCv: !!cv, verdict: i.verdict, feedback: i.feedback })),
    };
  }

  async sendFriend(a: CompanyActor, b: FriendInput, file?: Upload): Promise<OwnHiring> {
    const { id, job } = await this.insert(a, b.openingId, { name: b.name, phone: b.phone, source: 'EMPLOYEE', note: b.note }, file, a.userId);
    await this.tells.tell(a.companyId, await this.tells.hr(a.companyId, a.userId), a.userId, 'CANDIDATE_SENT', `${a.name} sent a candidate: ${b.name}`, job, { candidateId: id, name: b.name, by: a.name, job });
    return this.own(a);
  }

  async ownCv(a: CompanyActor, interviewId: string) {
    const [i] = await this.db.select({ id: interviews.candidateId }).from(interviews).where(and(eq(interviews.id, interviewId), eq(interviews.companyId, a.companyId), eq(interviews.interviewerId, a.userId), isNull(interviews.cancelledAt)));
    if (!i) throw new NotFoundException('Interview not found');
    return this.cvUrl(a, i.id);
  }
}
