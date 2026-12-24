import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { Location } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { fmtDay, fmtEgp, fmtPercent, planSummary, type DealPlanDetail, type PlanStep } from '@nova/shared';
import { api, errorMessage, query, QueryRegistry } from '../core/api';
import { fmtNumber, I18n } from '../core/i18n';
import { Confirm } from '../ui/confirm';
import { Flash } from '../ui/flash';
import { Icon } from '../ui/icons';
import { localDay, PLAN_TONE, planError } from '../ui/plan-bits';
import { PlanSteps } from '../ui/plan-steps';
import { Select, type SelectOption } from '../ui/select';
import { Empty, Notice } from '../ui/ui';

/** One deal's payment plan: Operations set it from the contract, the accountant checks it, the salesman can look. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Empty, Icon, Notice, PlanSteps, Select],
  host: { class: 'contents' },
  template: `
    @if (q.error() && !deal()) {
      <nv-notice tone="error">{{ err(q.error()) }}</nv-notice>
    } @else if (deal(); as d) {
      <div class="flex flex-wrap items-center gap-3">
        <button type="button" class="grid h-11 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')" (click)="back()"><nv-icon name="arrow-left" /></button>
        <h1 class="m-0 text-2xl font-semibold">{{ i.t('plans.forDeal', { client: d.clientName }) }}</h1>
        <span class="chip" [class]="tone[d.status]">{{ i.t('plans.status.' + d.status) }}</span>
      </div>
      <section class="panel flex flex-wrap gap-x-10 gap-y-3 px-5 py-4">
        <div><div class="text-[13px] text-ink-muted">{{ i.t('plans.unit') }}</div><bdi>{{ d.unit }}</bdi>@if (d.project) { · <bdi>{{ d.project }}</bdi> }</div>
        <div><div class="text-[13px] text-ink-muted">{{ i.t('plans.dealValue') }}</div><span class="tabular">{{ num(d.value) }}</span> {{ i.t('common.egp') }}</div>
        <div><div class="text-[13px] text-ink-muted">{{ i.t('common.salesman') }}</div><bdi>{{ d.salesmanName }}</bdi></div>
        <div>
          <div class="text-[13px] text-ink-muted">{{ i.t('plans.contract') }}</div>
          <div class="flex gap-1">
            @for (p of d.contractPages; track p.id) {
              <button type="button" class="h-9 w-9 cursor-pointer rounded border border-line-strong bg-surface text-xs font-semibold text-ink hover:bg-sunken" [attr.aria-label]="i.t('plans.page', { n: p.pageNo })" (click)="openPage(p.id)">{{ p.pageNo }}</button>
            }
          </div>
        </div>
      </section>
      @if (d.note) {
        <nv-notice tone="warn"><bdi>{{ d.note }}</bdi></nv-notice>
      }
      @if (error() && !editing()) {
        <nv-notice tone="error">{{ error() }}</nv-notice>
      }
      @if (editing()) {
        <form class="panel flex max-w-3xl flex-col gap-4 p-5" (submit)="$event.preventDefault(); save(d)">
          @if (templates().length) {
            <div class="field"><span>{{ i.t('plans.fromProject') }}</span><nv-select [ariaLabel]="i.t('plans.fromProject')" [placeholder]="i.t('admin.choose')" [options]="templates()" [value]="template()" (valueChange)="useTemplate($event)" /></div>
          }
          <div class="flex flex-wrap gap-3">
            <label class="field flex-[2_1_240px]">{{ i.t('plans.name') }}<input class="input" maxlength="120" [placeholder]="i.t('plans.namePlaceholder')" [value]="name()" (input)="name.set(val($event))" /></label>
            <label class="field w-44">{{ i.t('plans.contractDate') }}<input class="input" type="date" [value]="contractDate()" (input)="contractDate.set(val($event))" /></label>
          </div>
          <nv-plan-steps [initial]="steps()" />
          @if (d.versions.length) {
            <label class="field">{{ i.t('plans.reason') }}<input class="input" maxlength="500" [value]="reason()" (input)="reason.set(val($event))" /></label>
          }
          @if (error()) {
            <nv-notice tone="error">{{ error() }}</nv-notice>
          }
          <div class="flex gap-2">
            <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('plans.save') }}</button>
            <button type="button" class="btn btn-ghost" (click)="editing.set(false)">{{ i.t('common.cancel') }}</button>
          </div>
        </form>
      } @else if (d.versions[0]; as v) {
        <section class="panel overflow-hidden">
          <div class="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
            <div>
              <div class="text-lg font-semibold"><bdi>{{ v.name }}</bdi></div>
              <div class="text-ink-muted">{{ i.t('plans.contractDate') }}: {{ day(v.contractDate, i.locale) }}</div>
              <div class="text-[13px] text-ink-muted">{{ i.t('plans.setBy', { n: v.version, name: v.byName, at: i.dt(v.at) }) }}</div>
              @if (v.checkedByName) {
                <div class="text-[13px] text-ink-muted">{{ i.t('plans.checkedBy', { name: v.checkedByName, at: i.dt(v.checkedAt) }) }}</div>
              }
            </div>
            @if (d.canEdit) {
              <button type="button" class="btn btn-secondary" (click)="edit(d)">{{ i.t('plans.change') }}</button>
            }
          </div>
          @if (d.canCheck) {
            <div class="flex flex-wrap items-center gap-3 border-t border-line bg-sunken px-5 py-3">
              <span class="flex-1 font-medium">{{ i.t('plans.check') }}</span>
              <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="check(d, true)">{{ i.t('plans.matches') }}</button>
              <button type="button" class="btn btn-move" [disabled]="busy()" (click)="check(d, false)">{{ i.t('plans.notMatch') }}</button>
            </div>
          }
          <table class="table-std border-t border-line">
            <thead><tr><th>{{ i.t('plans.due') }}</th><th class="text-end!">{{ i.t('plans.percent') }}</th><th class="text-end!">{{ i.t('plans.amount') }}</th></tr></thead>
            <tbody>
              @for (x of v.installments; track x.position) {
                <tr>
                  <td>{{ day(x.dueDate, i.locale) }}</td>
                  <td class="tabular text-end"><bdi dir="ltr">{{ pct(x.percent) }}%</bdi></td>
                  <td class="tabular text-end"><bdi dir="ltr">{{ egp(x.amount) }}</bdi></td>
                </tr>
              }
            </tbody>
          </table>
        </section>
        @if (d.versions.length > 1) {
          <section class="panel px-5 py-4">
            <h2 class="m-0 text-[13px] font-medium text-ink-muted">{{ i.t('plans.history') }}</h2>
            <ul class="m-0 mt-1 flex list-none flex-col gap-3 p-0">
              @for (o of d.versions.slice(1); track o.version; let k = $index) {
                <li>
                  <bdi>{{ o.name }}</bdi>, {{ day(o.contractDate, i.locale) }}
                  <span class="block text-[13px] text-ink-muted">{{ summary(i, o.steps) }}</span>
                  <span class="block text-[13px] text-ink-muted">{{ i.t('plans.setBy', { n: o.version, name: o.byName, at: i.dt(o.at) }) }}</span>
                  @if (d.versions[k].reason; as why) {
                    <span class="block text-[13px]"><bdi>{{ why }}</bdi></span>
                  }
                </li>
              }
            </ul>
          </section>
        }
      } @else {
        <section class="panel flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <span class="text-ink-muted">{{ i.t('plans.waiting') }}</span>
          @if (d.canEdit) {
            <button type="button" class="btn btn-primary" (click)="edit(d)">{{ i.t('plans.add') }}</button>
          }
        </section>
      }
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class DealPlanPage {
  protected readonly i = inject(I18n);
  private readonly location = inject(Location);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly tone = PLAN_TONE;
  protected readonly num = fmtNumber;
  protected readonly egp = fmtEgp;
  protected readonly pct = fmtPercent;
  protected readonly day = fmtDay;
  protected readonly summary = planSummary;
  protected readonly err = errorMessage;
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  protected readonly q = query(() => ['deal-plan', this.id()], (k) => api.plans.ofDeal(String(k[1])));
  protected readonly deal = computed(() => (this.q.data()?.dealId === this.id() ? this.q.data()! : null));
  protected readonly editing = signal(false);
  private readonly projectPlans = query(
    () => (this.editing() && this.deal()?.projectId ? ['project-plans', this.deal()!.projectId] : null),
    (k) => api.plans.forProject(String(k[1])),
  );
  protected readonly templates = computed<SelectOption[]>(() => (this.projectPlans.data() ?? []).filter((p) => p.active).map((p) => ({ value: p.id, label: p.name })));
  protected readonly template = signal('');
  protected readonly name = signal('');
  protected readonly contractDate = signal('');
  protected readonly reason = signal('');
  protected readonly steps = signal<PlanStep[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private readonly editor = viewChild(PlanSteps);

  protected back() {
    this.location.back();
  }
  protected async openPage(id: string) {
    try {
      window.open((await api.attachments.url(id)).url, '_blank', 'noopener');
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  protected edit(d: DealPlanDetail) {
    const v = d.versions[0];
    this.template.set('');
    this.name.set(v?.name ?? '');
    this.contractDate.set(v?.contractDate ?? localDay());
    this.steps.set(v?.steps ?? []);
    this.reason.set('');
    this.error.set('');
    this.editing.set(true);
  }
  protected useTemplate(id: string) {
    const p = this.projectPlans.data()?.find((x) => x.id === id);
    if (!p) return;
    this.template.set(id);
    this.name.set(p.name);
    this.steps.set([...p.steps]);
  }

  private async run(work: () => Promise<DealPlanDetail>, done: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      this.q.set(await work());
      this.editing.set(false);
      this.registry.invalidate('deal-plans', 'deals');
      this.flash.show(this.i.t(done));
    } catch (e) {
      this.error.set(planError(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }

  protected save(d: DealPlanDetail) {
    const stop = (key: string) => this.error.set(this.i.t(`plans.err.${key}`));
    if (this.name().trim().length < 2) return stop('name');
    if (!this.contractDate()) return stop('contractDate');
    const r = this.editor()!.read();
    if ('error' in r) return stop(r.error);
    const version = d.versions[0]?.version ?? 0;
    if (version && !this.reason().trim()) return stop('PLAN_REASON');
    return void this.run(() => api.plans.set(d.dealId, { name: this.name().trim(), contractDate: this.contractDate(), steps: r.steps, reason: this.reason().trim() || null, version }), 'plans.saved');
  }

  protected async check(d: DealPlanDetail, ok: boolean) {
    let note: string | undefined;
    if (!ok) {
      const r = await this.confirm.askReason({ title: this.i.t('plans.notMatchTitle'), confirm: this.i.t('plans.notMatch'), reasonLabel: this.i.t('plans.notMatchTitle'), danger: true });
      if (!r) return;
      note = r;
    }
    await this.run(() => api.plans.check(d.dealId, { version: d.versions[0].version, ok, note }), ok ? 'plans.checkedDone' : 'plans.sentBack');
  }
}
