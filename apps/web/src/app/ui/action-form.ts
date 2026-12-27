import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CONTRACT_PAGES_REQUIRED, dayAfter, fmtDay, planSummary, VALUE_FAR, valueGap, type DealPlanChoice, type PlanChoices, DEAL_ACTIONS, actionsFor, LOST_REASONS, MEETING_PLACES, MEETING_RESULTS, meetingResultNeeded, NOT_REACHABLE_LIMIT, type LeadAction, type LeadSummary, type LostReason, type MeetingPlace, type MeetingResult, type PropertyItem } from '@nova/shared';
import { api, type ApiError, debounced, errorMessage, query, QueryRegistry } from '../core/api';
import { I18n } from '../core/i18n';
import { refusal } from './campaign-dialog';
import { Choice } from './choice';
import { Icon } from './icons';
import { nowSignal } from './lead-bits';
import { Notice, type Msg } from './ui';
import { Confirm } from './confirm';
import { localDay } from './plan-bits';
import { Select, type SelectOption } from './select';

type Page = { id: string; fileName: string } | null;

/** The salesman's 7 outcomes. A callback and a meeting need a time, Not interested a reason, deals the 5 contract pages. */

/** The deal unit picker lists at most this many matches; a search narrows the rest. */
const UNIT_PICKER_MAX = 100;
@Component({
  selector: 'nv-action-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Choice, FormsModule, Icon, Notice, Select],
  host: { class: 'flex flex-col gap-4' },
  template: `
    @if (askResult()) {
      <!-- The booked meeting's time has passed: its result goes with whatever happens next. -->
      <nv-choice class="rounded-lg bg-sunken p-4" [legend]="i.t('meetings.asked', { at: i.dt(lead().meetingAt) })" [options]="resultOptions" [value]="result()" (valueChange)="result.set($any($event))" />
    }
    <fieldset class="m-0 border-0 p-0">
      <legend class="mb-3 p-0 text-lg leading-7 font-semibold">{{ i.t(askResult() ? 'leads.whatNext' : 'leads.whatHappened') }}</legend>
      <div class="grid grid-cols-4 gap-2 max-sm:grid-cols-2">
        @for (a of actions(); track a) {
          <button
            type="button"
            [attr.aria-pressed]="action() === a"
            (click)="pick(a)"
            class="min-h-10 cursor-pointer rounded-lg border px-2 py-1.5 text-[13px] font-semibold max-sm:min-h-11"
            [class]="action() === a ? 'border-action bg-action text-action-ink' : 'border-line-strong bg-surface text-ink hover:bg-sunken'"
          >
            {{ i.t('actions.' + a) }}
          </button>
        }
      </div>
    </fieldset>

    @if (action() === 'CALL_BACK') {
      <div class="flex flex-wrap gap-4">
        <label class="field flex-[1_1_180px]">{{ i.t('leads.callbackDate') }}<input class="input" type="date" [(ngModel)]="date" required /></label>
        <label class="field flex-[1_1_140px]">{{ i.t('leads.time') }}<input class="input" type="time" [(ngModel)]="time" required /></label>
      </div>
    }

    @if (action() === 'MEETING') {
      <div class="flex flex-wrap gap-4">
        <label class="field flex-[1_1_180px]">{{ i.t('meetings.date') }}<input class="input" type="date" [min]="today" [(ngModel)]="meetDate" required /></label>
        <label class="field flex-[1_1_140px]">{{ i.t('meetings.time') }}<input class="input" type="time" [(ngModel)]="meetTime" required /></label>
      </div>
      <nv-choice [legend]="i.t('meetings.place')" [options]="placeOptions" [value]="place()" (valueChange)="place.set($any($event))" />
      <p class="m-0 text-[13px] text-ink-muted">{{ i.t('meetings.reminder') }}</p>
    }

    @if (action() === 'NOT_INTERESTED') {
      <nv-choice [legend]="i.t('lost.why')" [options]="reasonOptions" [value]="reason()" (valueChange)="reason.set($any($event))" />
    }

    @if (action() === 'NOT_REACHABLE') {
      <p class="m-0 text-[13px] text-ink-muted">{{ i.t(attempt() === limit ? 'lost.limitHint' : 'lost.attemptHint', { n: attempt() }) }}</p>
    }

    @if (isDeal()) {
      <div class="flex flex-col gap-3">
        <div class="flex flex-wrap gap-4">
          <div class="field flex-[2_1_260px]">
            <span>{{ i.t('leads.unitFromInventory') }}</span>
            <input
              class="input"
              type="search"
              [placeholder]="i.t('leads.unitSearch')"
              [attr.aria-label]="i.t('leads.unitSearch')"
              [ngModel]="unitQ()"
              (ngModelChange)="unitQ.set($event)"
            />
            <nv-select [options]="unitOptions()" [value]="propertyId()" (valueChange)="pickUnit($event)" [placeholder]="units() === null ? i.t('common.loading') : i.t('leads.pickUnit')" [ariaLabel]="i.t('leads.unitFromInventory')" />
            @if (units()?.length === 0) {
              <span class="text-[13px] text-urgent">{{ unitQd() ? i.t('leads.noUnitMatch') : i.t('leads.noUnits') }}</span>
            } @else if (unitTotal() > (units()?.length ?? 0)) {
              <span class="text-[13px] text-ink-muted" aria-live="polite">{{ i.t('leads.unitsCapped', { n: units()!.length, total: unitTotal() }) }}</span>
            }
          </div>
          <label class="field flex-[1_1_160px]">
            {{ i.t('leads.dealValue') }}
            <input class="input tabular" inputmode="numeric" dir="ltr" [value]="value()" (input)="typeValue($event)" required />
            @if (picked(); as u) {
              <span class="text-[13px] font-normal text-ink-muted">{{ i.t('leads.listed', { p: grouped(u.price) }) }}</span>
            }
            @if (gap(); as g) {
              <span class="text-[13px] font-medium text-urgent" role="status">{{ i.t(g < 0 ? 'gap.warnBelow' : 'gap.warnAbove', { n: abs(g), price: grouped(picked()!.price) }) }}</span>
            }
          </label>
        </div>
        @if (plans(); as c) {
          <div class="flex flex-wrap gap-4">
            <div class="field flex-[2_1_260px]">
              <span>{{ i.t('plans.pick') }}</span>
              @if (planOptions().length > 1) {
                <nv-select [options]="planOptions()" [value]="plan()" (valueChange)="plan.set($event)" [placeholder]="i.t('plans.pickHint')" [ariaLabel]="i.t('plans.pick')" />
              } @else {
                <span class="text-[13px] font-normal text-ink-muted">{{ i.t('plans.noneYet') }}</span>
              }
              @if (pickedPlan(); as p) {
                <span class="text-[13px] font-normal text-ink-muted">{{ summary(i, p.steps) }}</span>
              }
            </div>
            @if (pickedPlan()) {
              <label class="field flex-[1_1_160px]">{{ i.t('plans.contractDate') }}<input class="input" type="date" [(ngModel)]="contractDate" required /></label>
            }
          </div>
          @if (plan() === 'other') {
            <label class="field">{{ i.t('plans.whatDifferent') }}<input class="input" maxlength="500" [(ngModel)]="planNote" /></label>
          }
        }
        <div class="text-[13px] font-medium">{{ i.t('leads.contract') }}</div>
        <div class="flex flex-wrap gap-2">
          @for (p of pages(); track $index) {
            <label
              class="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-[13px] font-semibold"
              [class]="p ? 'border-positive bg-positive-soft text-positive' : 'border-dashed border-line-strong text-ink-muted hover:bg-sunken'"
            >
              <nv-icon [name]="p ? 'check' : 'upload'" />
              {{ p ? i.t('leads.pageAdded', { n: $index + 1 }) : i.t('leads.addPage', { n: $index + 1 }) }}
              <input type="file" accept="application/pdf,image/*" class="sr-only" (change)="upload($index, $event)" />
            </label>
          }
        </div>
        <nv-notice>{{ i.t('leads.toFinance') }}{{ until() ? ' ' + i.t('reserve.newUntil', { day: until()! }) : '' }}</nv-notice>
      </div>
    }

    <label class="field">{{ i.t('leads.note') }}<textarea class="input" [(ngModel)]="note" maxlength="2000"></textarea></label>
    @if (msg(); as m) {
      <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
    }
    <!-- In a dialog the actions stay pinned to its bottom edge while the form scrolls. -->
    <div [class]="dialog() ? 'sticky -bottom-6 z-10 -mx-6 -mb-6 flex items-center justify-end gap-3 border-t border-line bg-surface px-6 py-3' : 'flex flex-wrap items-center gap-3'">
      @if (dialog()) {
        <button type="button" class="btn btn-secondary" (click)="cancel.emit()">{{ i.t('common.cancel') }}</button>
      }
      @if (missing(); as why) {
        <span id="nv-save-why" class="self-center text-[13px] text-ink-muted" [class.order-first]="dialog()" [class.me-auto]="dialog()" aria-live="polite">{{ why }}</span>
      }
      <button type="button" class="btn btn-primary" (click)="save()" [disabled]="!ready() || busy()" [attr.aria-describedby]="missing() ? 'nv-save-why' : null">{{ i.t('leads.saveAction') }}</button>
    </div>
  `,
})
export class ActionForm {
  protected readonly i = inject(I18n);
  private readonly registry = inject(QueryRegistry);
  private readonly confirm = inject(Confirm);
  readonly lead = input.required<LeadSummary>();
  /** Fires with a confirmation the page shows, since this form goes away when the lead leaves the list. */
  readonly saved = output<string>();
  /** Shown in the Record outcome dialog: a pinned footer with Cancel beside Save. */
  readonly dialog = input(false);
  readonly cancel = output<void>();
  protected readonly actions = computed(() => actionsFor(this.lead()));
  protected readonly action = signal<LeadAction | null>(null);
  protected readonly date = signal('');
  protected readonly time = signal('');
  protected readonly today = localDay();
  protected readonly meetDate = signal('');
  protected readonly meetTime = signal('');
  protected readonly place = signal<MeetingPlace | ''>('');
  protected readonly placeOptions: SelectOption[] = MEETING_PLACES.map((p) => ({ value: p, label: this.i.t('meetings.places.' + p) }));
  /** Whether the meeting booked before took place. Asked once its time has passed, whatever the next outcome is. */
  protected readonly result = signal<MeetingResult | ''>('');
  protected readonly resultOptions: SelectOption[] = MEETING_RESULTS.map((r) => ({ value: r, label: this.i.t('meetings.results.' + r) }));
  private readonly now = nowSignal();
  protected readonly askResult = computed(() => meetingResultNeeded(this.lead(), new Date(this.now())));
  protected readonly reason = signal<LostReason | ''>('');
  protected readonly reasonOptions: SelectOption[] = LOST_REASONS.map((r) => ({ value: r, label: this.i.t('lost.reasons.' + r) }));
  protected readonly limit = NOT_REACHABLE_LIMIT;
  protected readonly attempt = computed(() => this.lead().notReachableCount + 1);
  protected readonly propertyId = signal('');
  /** Units this lead's deal may use: available ones, and any it already reserved. null while loading. */
  protected readonly units = signal<PropertyItem[] | null>(null);
  protected readonly unitOptions = computed<SelectOption[]>(() => {
    const project = this.lead().project?.toLowerCase();
    // The unit this client already reserved comes first, then units in the project they asked about.
    const rank = (u: PropertyItem) => (u.status === 'RESERVED' ? 2 : 0) + (u.projectName.toLowerCase() === project ? 1 : 0);
    const list = [...(this.units() ?? [])].sort((x, y) => rank(y) - rank(x));
    return list.map((u) => ({
      value: u.id,
      group: `${u.projectName} · ${u.developerName}`,
      label: [
        u.code,
        this.i.t('types.' + u.propertyType),
        u.areaSqm ? `${u.areaSqm} m²` : '',
        this.i.money(u.price),
        u.status === 'RESERVED' ? this.i.t('leads.reservedByThis') : '',
      ]
        .filter(Boolean)
        .join(' · '),
    }));
  });
  protected readonly value = signal('');
  /** How far the value is from the unit's list price, when that is far enough to ask about. */
  protected readonly gap = computed(() => (this.isDeal() && this.propertyId() ? valueGap(this.amount(), this.picked()?.price) : null));
  protected readonly abs = Math.abs;
  private readonly rules = query(() => (this.action() === 'RESERVATION' ? ['rules'] : null), () => api.settings.rules());
  protected readonly until = computed(() => {
    const days = this.action() === 'RESERVATION' ? this.rules.data()?.reservationDays : null;
    return days ? fmtDay(dayAfter(this.today, days), this.i.locale) : null;
  });
  /** The plans of the picked unit's project, and the reservation's plan. null while loading or if they can't be read. */
  protected readonly plans = signal<PlanChoices | null>(null);
  /** A plan's id, 'same' as the reservation, 'other' for a different one in the contract, or '' when not picked. */
  protected readonly plan = signal('');
  protected readonly contractDate = signal('');
  protected readonly planNote = signal('');
  protected readonly summary = planSummary;
  protected readonly pickedPlan = computed(() => this.plans()?.plans.find((p) => p.id === this.plan()) ?? null);
  protected readonly planOptions = computed<SelectOption[]>(() => {
    const c = this.plans();
    if (!c) return [];
    return [
      ...(c.reserved ? [{ value: 'same', label: this.i.t('plans.same', { name: c.reserved.name }) }] : []),
      ...c.plans.map((p) => ({ value: p.id, label: p.name })),
      { value: 'other', label: this.i.t('plans.different') },
    ];
  });
  protected readonly note = signal('');
  protected readonly pages = signal<Page[]>(Array(CONTRACT_PAGES_REQUIRED).fill(null));
  protected readonly busy = signal(false);
  protected readonly msg = signal<Msg>(null);
  protected readonly isDeal = computed(() => {
    const a = this.action();
    return a ? DEAL_ACTIONS.includes(a) : false;
  });
  /** What still blocks Save, in words shown beside it; null when the form can be saved. */
  protected readonly missing = computed<string | null>(() => {
    const a = this.action();
    const t = this.i.t;
    if (this.askResult() && !this.result()) return t('leads.needResult');
    if (!a) return t('leads.needOutcome');
    if (a === 'CALL_BACK' && !(this.date() && this.time())) return t('leads.needDateTime');
    if (a === 'MEETING') {
      if (!(this.meetDate() && this.meetTime())) return t('leads.needDateTime');
      if (new Date(`${this.meetDate()}T${this.meetTime()}`).getTime() <= this.now()) return t('leads.needFuture');
      if (!this.place()) return t('leads.needPlace');
    }
    if (a === 'NOT_INTERESTED') {
      if (!this.reason()) return t('leads.needReason');
      if (this.reason() === 'OTHER' && !this.note().trim()) return t('leads.needReasonNote');
    }
    if (this.isDeal()) {
      if (!this.propertyId()) return t('leads.needUnit');
      if (!(this.amount() > 0)) return t('leads.needValue');
      if (this.planOptions().length > 1) {
        if (!this.plan()) return t('plans.needPick');
        if (this.pickedPlan() && !this.contractDate()) return t('plans.err.contractDate');
        if (this.plan() === 'other' && !this.planNote().trim()) return t('plans.needNote');
      }
      const gaps = this.pages().flatMap((p, i) => (p ? [] : [i + 1]));
      if (gaps.length === 1) return t('leads.needPage', { n: gaps[0] });
      if (gaps.length === 2) return t('leads.needPages2', { a: gaps[0], b: gaps[1] });
      if (gaps.length > 2) return t('leads.needPagesN', { list: gaps.slice(0, -1).join(', '), last: gaps[gaps.length - 1] });
    }
    return null;
  });
  protected readonly ready = computed(() => this.missing() === null);
  private amount() {
    // Digits only: deals.value and properties.price are whole pounds (bigint). If prices ever get decimals, keep the '.'.
    return Number(this.value().replace(/[^\d]/g, ''));
  }

  protected pick(a: LeadAction) {
    this.action.set(a);
  }

  /**
   * The unit picker searches the server (code, project, developer, building) and shows the first 100 matches, with
   * "Showing 100 of 840. Type to narrow." when there are more. The unit already picked stays in the list.
   */
  protected readonly unitQ = signal('');
  protected readonly unitQd = debounced(this.unitQ);
  protected readonly unitTotal = signal(0);
  protected readonly picked = signal<PropertyItem | null>(null);
  private unitRun = 0;
  private readonly unitLoader = effect(() => {
    if (!this.isDeal()) return;
    const q = this.unitQd().trim() || undefined;
    const forLead = this.lead().id;
    untracked(() => void this.loadUnits(forLead, q));
  });

  private async loadUnits(forLead: string, q: string | undefined) {
    const run = ++this.unitRun;
    try {
      const [page, count] = await Promise.all([
        api.inventory.properties({ forLead, q, limit: UNIT_PICKER_MAX }),
        api.inventory.propertiesCount({ forLead, q }),
      ]);
      if (run !== this.unitRun) return;
      const keep = this.picked();
      this.units.set(keep && !page.items.some((u) => u.id === keep.id) ? [keep, ...page.items] : page.items);
      this.unitTotal.set(count.total);
    } catch (e) {
      if (run !== this.unitRun) return;
      this.units.set([]);
      this.msg.set({ tone: 'error', text: errorMessage(e) });
    }
  }

  /**
   * Digits only, grouped as they are typed: 3,650,000. The input is rewritten here every time (a bound value that
   * comes out the same would leave a typed letter on screen), and the caret is put back after the same number of
   * digits, so editing the middle of 1,000,000 doesn't jump to the end.
   */
  protected typeValue(ev: Event) {
    const el = ev.target as HTMLInputElement;
    const toLatin = (x: string) => x.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    const raw = toLatin(el.value);
    const digitsBeforeCaret = toLatin(el.value.slice(0, el.selectionStart ?? el.value.length)).replace(/\D/g, '').length;
    const digits = raw.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    const shown = digits ? this.grouped(Number(digits)) : '';
    this.value.set(shown);
    el.value = shown;
    // Caret after the same count of digits (leading zeros dropped can shorten it).
    let pos = 0;
    for (let seen = 0; pos < shown.length && seen < Math.min(digitsBeforeCaret, digits.length); pos++) if (/\d/.test(shown[pos])) seen++;
    el.setSelectionRange(pos, pos);
  }
  protected grouped = (n: number) => n.toLocaleString('en-US');

  protected pickUnit(id: string) {
    this.propertyId.set(id);
    const u = this.units()?.find((x) => x.id === id);
    this.picked.set(u ?? null);
    // The unit's list price is the starting point; the salesman changes it if the deal differs.
    if (u) this.value.set(this.grouped(u.price));
    void this.loadPlans(id);
  }

  private async loadPlans(unit: string) {
    this.plans.set(null);
    this.plan.set('');
    this.contractDate.set(localDay());
    try {
      const c = await api.plans.choices(unit, this.lead().id);
      if (this.propertyId() !== unit) return;
      this.plans.set(c);
      // Nothing to choose when there is one answer: the reservation's plan, or the project's only plan.
      this.plan.set(c.reserved ? 'same' : c.plans.length === 1 ? c.plans[0].id : '');
    } catch {
      // The sale goes on without a plan; Operations adds it.
    }
  }

  private planChoice(): DealPlanChoice | null {
    if (this.pickedPlan()) return { planId: this.plan(), contractDate: this.contractDate() };
    return this.plan() === 'other' ? { note: this.planNote().trim() } : null;
  }

  async upload(idx: number, ev: Event) {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const r = await api.attachments.upload(file, file.name);
      this.pages.update((p) => p.map((x, j) => (j === idx ? r : x)));
    } catch (e) {
      this.msg.set({ tone: 'error', text: errorMessage(e) });
    }
  }

  /** One question before a deal is sent, and a pointed one when its value is far from the list price. */
  private askDeal(action: LeadAction, client: string) {
    const t = this.i.t;
    const g = this.gap();
    const unit = this.picked()?.code ?? '';
    const body = t('confirm.dealBody', { unit, status: t('propStatus.' + (action === 'DONE_DEAL' ? 'SOLD' : 'RESERVED')) });
    if (g === null) return this.confirm.ask({ title: t('confirm.dealTitle', { kind: t('actions.' + action), client }), body, confirm: t('leads.saveAction') });
    return this.confirm.ask({
      title: t('gap.confirmTitle', { value: this.value() }),
      body: `${t(g < 0 ? 'gap.confirmBelow' : 'gap.confirmAbove', { n: Math.abs(g), price: this.grouped(this.picked()!.price), unit })} ${body}`,
      confirm: t('gap.yes'),
      cancel: t('gap.fix'),
      danger: true,
    });
  }

  async save() {
    const action = this.action();
    if (!action) return;
    const client = this.lead().client.name;
    if (this.isDeal()) {
      if (!(await this.askDeal(action, client))) return;
    } else if (action === 'NOT_INTERESTED') {
      const ok = await this.confirm.ask({
        title: this.i.t('confirm.notInterestedTitle', { client }),
        body: this.i.t('confirm.notInterestedBody'),
        confirm: this.i.t('leads.saveAction'),
      });
      if (!ok) return;
    }
    this.busy.set(true);
    this.msg.set(null);
    try {
      await api.leads.action(this.lead().id, {
        action,
        note: this.note() || null,
        callbackAt: action === 'CALL_BACK' && this.date() && this.time() ? new Date(`${this.date()}T${this.time()}`).toISOString() : null,
        meetingAt: action === 'MEETING' ? new Date(`${this.meetDate()}T${this.meetTime()}`).toISOString() : null,
        meetingPlace: action === 'MEETING' ? this.place() || null : null,
        meetingResult: this.askResult() ? this.result() || null : null,
        lostReason: action === 'NOT_INTERESTED' ? this.reason() || null : null,
        deal: this.isDeal() ? { propertyId: this.propertyId(), value: this.amount(), confirmValue: this.gap() !== null, plan: this.planChoice() } : null,
        contractAttachmentIds: this.isDeal() ? this.pages().filter(Boolean).map((p) => p!.id) : undefined,
      });
      const done = this.i.t(this.isDeal() ? 'leads.savedDeal' : 'leads.savedFor', {
        action: this.i.t('actions.' + action),
        client: this.lead().client.name,
      });
      this.msg.set({ tone: 'success', text: done });
      this.action.set(null);
      this.note.set('');
      this.meetDate.set('');
      this.meetTime.set('');
      this.place.set('');
      this.result.set('');
      this.reason.set('');
      this.pages.set(Array(CONTRACT_PAGES_REQUIRED).fill(null));
      this.propertyId.set('');
      this.value.set('');
      this.units.set(null);
      this.plans.set(null);
      this.planNote.set('');
      this.registry.invalidate('leads', 'counts', 'perf', 'lead', 'inv-projects', 'deals', 'matches');
      this.saved.emit(done);
    } catch (e) {
      const now = refusal(e) === VALUE_FAR ? ((e as ApiError).body as { listPrice?: number }).listPrice : undefined;
      const u = this.picked();
      if (now && u) {
        // The price changed after the unit was picked: take the new one, and the warning beside the value asks again.
        this.picked.set({ ...u, price: now });
        const g = this.gap();
        if (g !== null) this.msg.set({ tone: 'error', text: this.i.t(g < 0 ? 'gap.warnBelow' : 'gap.warnAbove', { n: Math.abs(g), price: this.grouped(now) }) });
      } else this.msg.set({ tone: 'error', text: errorMessage(e) });
    } finally {
      this.busy.set(false);
    }
  }
}
