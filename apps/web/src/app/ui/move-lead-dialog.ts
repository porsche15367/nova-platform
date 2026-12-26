import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, Injectable, signal, viewChild } from '@angular/core';
import { BrnDialogDescription, BrnDialogService, BrnDialogTitle, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { RECYCLABLE_STATUSES, type AssignableTarget, type CompanyRules, type LeadStatus, type LeadSummary } from '@nova/shared';
import { Session } from '../core/session';
import { firstValueFrom } from 'rxjs';
import { ApiError } from '@nova/api-client';
import { api, errorMessage, QueryRegistry } from '../core/api';
import { dayOf } from '../core/hr';
import { I18n } from '../core/i18n';
import { Flash } from './flash';
import { Icon } from './icons';
import { LeadText, ResponseClock } from './lead-bits';
import { BidiText } from './ltr';
import { OutcomeBadge } from './ui';

export type MoveMode = 'move' | 'recycle' | 'assign';
/** Alerts a manager can act on by moving the lead. */
export const movable = (n: { type: string; leadId: string | null }) => !!n.leadId && (['CLOCK_EXPIRED', 'AUTO_SWITCH_FAILED', 'NOT_REACHABLE_LIMIT'].includes(n.type));
const REASONS = ['noAction', 'absent', 'clientAsked', 'rebalance'] as const;
const RECYCLE_REASONS = ['fresh', 'ready', 'number'] as const;

/**
 * What a manager can do with a lead from a notification row: Move, Recycle (Not interested or Not reachable,
 * when the company's rules let their role recycle), or nothing. A status the row doesn't know yet means Move;
 * the popup still turns into Recycle once it loads the lead.
 */
@Injectable({ providedIn: 'root' })
export class LeadMoveAccess {
  private readonly s = inject(Session);
  private readonly rules = signal<CompanyRules | null>(null);
  private asked = false;
  readonly canRecycle = computed(() => this.s.has('CEO', ...(this.rules()?.recycleRoles ?? [])));
  /** Whether canRecycle is final: the rules have arrived, or the CEO, who can always recycle. */
  readonly known = computed(() => this.rules() !== null || this.s.has('CEO'));
  action(status: LeadStatus | null | undefined): 'move' | 'recycle' | null {
    if (!status || !RECYCLABLE_STATUSES.includes(status)) return 'move';
    if (!this.asked) {
      this.asked = true;
      api.settings.rules().then((r) => this.rules.set(r), () => undefined);
    }
    return this.canRecycle() ? 'recycle' : null;
  }
  /**
   * The button on a lead row for a manager: Send for a lead still waiting with Operations (only company-wide
   * roles can route it from there), otherwise Move or Recycle as above. Null means no button.
   */
  rowAction(l: Pick<LeadSummary, 'stage' | 'status' | 'holder'>): MoveMode | null {
    if (!l.holder) return null;
    if (l.stage === 'OPERATIONS') return this.s.has('CEO', 'GM', 'DIRECTOR') ? 'assign' : null;
    return this.action(l.status);
  }
}

interface Ctx {
  leadId: string;
  lead: LeadSummary | null;
  mode: MoveMode;
  close: (result?: 'moved') => void;
}

/**
 * Move, recycle or send one lead, from wherever the manager sees it. One step: the popup itself is the confirmation,
 * with a line that says what will happen. A sheet from the bottom on a phone.
 */
@Component({
  selector: 'nv-move-lead-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BidiText, BrnDialogTitle, BrnDialogDescription, Icon, OutcomeBadge, ResponseClock],
  host: {
    class:
      'nv-dialog flex max-h-[calc(100dvh-2rem)] w-[min(520px,calc(100vw-2rem))] flex-col rounded-[16px] border border-line bg-surface shadow-xl max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:rounded-b-none max-sm:rounded-t-[18px] max-sm:border-x-0 max-sm:border-b-0',
    '(keydown.enter)': 'enter($event)',
  },
  template: `
    <header class="flex items-start gap-3 border-b border-line ps-6 pe-3 pt-4 pb-3 max-sm:ps-4">
      <div class="min-w-0 flex-1 pt-1">
        <h2 brnDialogTitle class="m-0 text-lg leading-7 font-semibold">
          {{ i.t('moveDlg.title.' + mode()) }}<span class="sr-only">: {{ lead()?.client?.name }}</span>
        </h2>
        <p brnDialogDescription class="sr-only">{{ i.t('moveDlg.desc') }}</p>
      </div>
      <button type="button" class="grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.close')" (click)="c.close()">
        <nv-icon name="x" />
      </button>
    </header>

    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4 max-sm:px-4">
      <!-- The lead, so the manager knows what they're moving. -->
      <section class="rounded-[12px] border border-line bg-sunken px-4 py-3 text-sm">
        @if (lead(); as l) {
          <div class="flex items-start gap-3">
            <div class="min-w-0 flex-1">
              <div class="truncate text-base font-semibold">{{ l.client.name }}</div>
              <div class="text-ink-muted">{{ txt.want(l) }}@if (l.budgetMin || l.budgetMax) { · <span class="tabular"><nv-bidi [text]="txt.budget(l)" /></span>}</div>
              <div class="mt-1 text-ink-muted">
                @if (l.holder) {
                  {{ i.t('moveDlg.with') }} @if (l.stage === 'OPERATIONS') {{{ i.t('stages.OPERATIONS') }}{{ ' · ' }}}<bdi>{{ l.holder.name }}</bdi>@if (l.team) {{{ sep }}<bdi>{{ l.team.name }}</bdi>}
                } @else {
                  {{ i.t('moveDlg.noHolder') }}
                }
              </div>
            </div>
            @if (closedLead()) {
              <!-- A closed lead's clock is not the point here: say what it is instead of "Overdue". -->
              <nv-outcome class="shrink-0" [status]="l.status" />
            } @else if (l.clockDeadline) {
              <nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" [bar]="false" />
            } @else {
              <span class="chip shrink-0 bg-surface">{{ i.t('actions.' + l.status) }}</span>
            }
          </div>
        } @else {
          <div class="flex flex-col gap-2" [attr.aria-label]="i.t('common.loading')">
            <span class="h-4 w-1/2 animate-pulse rounded bg-line"></span>
            <span class="h-3 w-3/4 animate-pulse rounded bg-line"></span>
          </div>
        }
      </section>

      @if (blocked()) {
        <p role="status" class="m-0 rounded-[10px] bg-clock-soft px-3 py-2 text-sm text-clock-ink">{{ i.t('moveDlg.cannotRecycle', { status: i.t('actions.' + lead()!.status) }) }}</p>
      } @else if (switched()) {
        <p role="status" class="m-0 rounded-[10px] bg-clock-soft px-3 py-2 text-sm text-clock-ink">{{ i.t('moveDlg.useRecycle', { status: i.t('actions.' + lead()!.status) }) }}</p>
      }

      @if (!blocked()) {
      <!-- Move to: least loaded first; the current holder and anyone turned off never show. -->
      <div class="flex flex-col gap-2">
        <span id="nv-move-to" class="text-sm font-semibold">{{ mode() === 'recycle' ? i.t('moveDlg.recycleTo') : mode() === 'assign' ? i.t('moveDlg.sendTo') : i.t('history.moveTo') }}</span>
        @if (targets() && targets()!.length > 6) {
          <label class="relative block">
            <span class="sr-only">{{ i.t('moveDlg.search') }}</span>
            <nv-icon name="search" class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input #search class="input w-full ps-10" type="search" [placeholder]="i.t('moveDlg.search')" (input)="q.set(search.value)" />
          </label>
        }
        <div #list role="radiogroup" aria-labelledby="nv-move-to" class="flex max-h-[280px] flex-col overflow-y-auto rounded-[12px] border border-line max-sm:max-h-none" (keydown)="arrows($event)">
          @if (!targets()) {
            @for (x of [1, 2, 3]; track x) {
              <div class="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
                <span class="h-4 w-4 animate-pulse rounded-full bg-sunken"></span>
                <span class="h-3 flex-1 animate-pulse rounded bg-sunken"></span>
              </div>
            }
          } @else if (!shown().length) {
            <p class="m-0 px-4 py-6 text-center text-sm text-ink-muted">{{ targets()!.length ? i.t('leads.noMatch') : i.t('moveDlg.nobody') }}</p>
          } @else {
            @for (t of shown(); track t.id; let k = $index) {
              <button
                type="button"
                role="radio"
                data-target
                [attr.aria-checked]="to() === t.id"
                [attr.tabindex]="to() ? (to() === t.id ? 0 : -1) : k === 0 ? 0 : -1"
                class="flex min-h-12 w-full cursor-pointer items-center gap-3 border-0 border-b border-line bg-transparent px-4 py-2.5 text-start text-ink last:border-b-0 hover:bg-sunken aria-checked:bg-action-soft"
                (click)="to.set(t.id)"
              >
                <span aria-hidden="true" class="grid h-4 w-4 shrink-0 place-items-center rounded-full border-2" [class]="to() === t.id ? 'border-action' : 'border-line-strong'">
                  @if (to() === t.id) { <span class="h-2 w-2 rounded-full bg-action"></span> }
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-medium">{{ t.name }}</span>
                  <span class="block truncate text-xs text-ink-muted">{{ i.t('roles.' + t.role) }}@if (t.teamName) {{{ ' · ' }}<bdi>{{ t.teamName }}</bdi>}</span>
                  @if (t.awayUntil) {
                    <span class="block text-xs font-medium text-clock-ink">{{ i.t('hr.time.away', { day: day(t.awayUntil) }) }}</span>
                  }
                </span>
                <span class="shrink-0 text-xs text-ink-muted tabular">{{ i.t('moveDlg.open', { n: t.openFresh }) }}</span>
              </button>
            }
          }
        </div>
      </div>

      @if (mode() !== 'assign') {
        <div class="flex flex-col gap-2">
          <label for="nv-move-reason" class="text-sm font-semibold">
            {{ i.t('common.reason') }}@if (mode() === 'recycle') { <span class="font-normal text-ink-muted"> ({{ i.t('moveDlg.optional') }})</span> }
          </label>
          <div class="flex flex-wrap gap-2">
            @for (r of reasonKeys(); track r) {
              <button type="button" class="h-9 shrink-0 cursor-pointer rounded-full border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink hover:bg-sunken" (click)="pickReason(r)">
                {{ i.t(r) }}
              </button>
            }
          </div>
          <textarea
            #reasonBox
            id="nv-move-reason"
            class="input min-h-[72px] w-full py-2"
            rows="2"
            maxlength="500"
            [required]="mode() === 'move'"
            [value]="reason()"
            (input)="reason.set(reasonBox.value)"
          ></textarea>
        </div>
      }
      }

      @if (error(); as e) {
        <p role="alert" class="m-0 rounded-[10px] bg-urgent-soft px-3 py-2 text-sm text-urgent">{{ e }}</p>
      }
    </div>

    <footer class="flex flex-col gap-3 border-t border-line px-6 py-3 max-sm:px-4 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <p class="m-0 rounded-[10px] bg-action-soft px-3 py-2 text-sm text-ink" [class.hidden]="!what()" aria-live="polite">{{ what() ?? '' }}</p>
      <div class="flex justify-end gap-2">
      <button type="button" class="btn btn-secondary" (click)="c.close()">{{ i.t('common.cancel') }}</button>
      @if (!blocked()) {
      <button type="button" class="btn" [class]="mode() === 'assign' ? 'btn-primary' : 'btn-move-solid'" [disabled]="!ready() || busy()" [attr.aria-busy]="busy()" (click)="save()">
        @if (busy()) { <span aria-hidden="true" class="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"></span> }
        {{ i.t('moveDlg.go.' + mode()) }}
      </button>
      }
      </div>
    </footer>
  `,
})
export class MoveLeadDialogView {
  protected readonly i = inject(I18n);
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly txt = inject(LeadText);
  protected readonly c = injectBrnDialogContext<Ctx>();
  private readonly registry = inject(QueryRegistry);
  private readonly flash = inject(Flash);
  private readonly listEl = viewChild<ElementRef<HTMLElement>>('list');
  /** Quick-pick reasons, as dictionary keys: recycling has its own. */
  protected readonly reasonKeys = computed(() =>
    this.mode() === 'recycle' ? RECYCLE_REASONS.map((r) => `moveDlg.recycleReasons.${r}`) : REASONS.map((r) => `moveDlg.reasons.${r}`),
  );
  protected readonly sep = this.txt.sep;

  protected readonly lead = signal<LeadSummary | null>(this.c.lead);
  protected readonly targets = signal<AssignableTarget[] | null>(null);
  /**
   * Move on a Not interested or Not reachable lead becomes Recycle: a plain move would keep the closed status
   * and start a clock, and the server refuses it. This covers alerts and links that still say Move.
   */
  protected readonly mode = computed<MoveMode>(() => {
    const l = this.lead();
    return this.c.mode === 'move' && l && RECYCLABLE_STATUSES.includes(l.status) ? 'recycle' : this.c.mode;
  });
  protected readonly switched = computed(() => this.c.mode !== this.mode());
  private readonly access = inject(LeadMoveAccess);
  /** Recycle is the only way on, and this person's role can't recycle under the company's rules. */
  protected readonly blocked = computed(() => this.mode() === 'recycle' && this.access.known() && this.access.action(this.lead()?.status ?? 'NOT_INTERESTED') === null);
  protected readonly closedLead = computed(() => {
    const l = this.lead();
    return !!l && RECYCLABLE_STATUSES.includes(l.status);
  });
  private readonly minutes = signal<number | null>(null);
  protected readonly q = signal('');
  protected readonly to = signal('');
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    const list = this.targets() ?? [];
    return q ? list.filter((t) => `${t.name} ${t.teamName ?? ''}`.toLowerCase().includes(q)) : list;
  });
  private readonly target = computed(() => this.targets()?.find((t) => t.id === this.to()) ?? null);
  protected readonly ready = computed(() => !!this.lead() && !!this.target() && (this.mode() !== 'move' || this.reason().trim().length > 0));
  /** "Rania gets it now with a fresh 15-minute clock. Youssef is told it was moved." */
  protected readonly what = computed(() => {
    const t = this.target();
    if (!t) return null;
    const first = t.name.split(' ')[0];
    const gets = t.role === 'SALESMAN' && this.minutes()
      ? this.i.t('moveDlg.what.getsClock', { name: first, n: this.minutes()! })
      : this.i.t('moveDlg.what.gets', { name: first });
    const holder = this.lead()?.holder?.name;
    return holder && this.mode() !== 'assign' ? `${gets} ${this.i.t('moveDlg.what.told', { name: holder.split(' ')[0] })}` : gets;
  });

  constructor() {
    void this.load();
  }

  private async load() {
    // The lead decides Move or Recycle, so know it before listing who can take it.
    if (!this.lead()) await api.leads.get(this.c.leadId).then((l) => this.lead.set(l), () => undefined);
    api.settings.rules().then((r) => this.minutes.set(r.clockMinutes), () => undefined);
    await this.loadTargets();
    requestAnimationFrame(() => this.radios()[0]?.focus());
  }
  private async loadTargets() {
    try {
      const list = await api.leads.targets(this.c.leadId);
      const holderId = this.lead()?.holder?.id;
      const rank = (r: string) => (r === 'SALES_MANAGER' ? 0 : r === 'TEAM_LEADER' ? 1 : 2);
      const kept = list.filter((x) => x.id !== holderId && (this.mode() !== 'recycle' || x.role === 'SALESMAN'));
      // Sending from the queue goes down the chain, so the next level comes first; the server's order (least loaded) holds within it.
      this.targets.set(this.mode() === 'assign' ? [...kept].sort((x, y) => rank(x.role) - rank(y.role)) : kept);
      if (this.to() && !this.targets()!.some((t) => t.id === this.to())) this.to.set('');
    } catch (e) {
      this.targets.set([]);
      this.error.set(errorMessage(e));
    }
  }

  /** A quick pick fills an empty box, or is added to what the manager already typed. */
  protected pickReason(key: string) {
    const chip = this.i.t(key);
    const cur = this.reason().trim();
    if (cur.includes(chip)) return;
    this.reason.set(cur ? `${cur}${this.txt.sep}${chip}` : chip);
  }

  private movedText(body: unknown) {
    const holder = (body as { holder?: string | null } | null)?.holder;
    return holder ? this.i.t('moveDlg.movedTo', { name: holder }) : this.i.t('moveDlg.gone');
  }

  private radios() {
    return [...(this.listEl()?.nativeElement.querySelectorAll<HTMLButtonElement>('[data-target]') ?? [])];
  }
  /** Arrow keys move the choice, as in any radio group. */
  protected arrows(e: KeyboardEvent) {
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return;
    e.preventDefault();
    const rows = this.radios();
    const at = Math.max(0, rows.indexOf(document.activeElement as HTMLButtonElement));
    const fwd = e.key === 'ArrowDown' || e.key === (this.i.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight');
    const next = rows[(at + (fwd ? 1 : -1) + rows.length) % rows.length];
    next?.focus();
    next?.click();
  }
  protected enter(e: Event) {
    if ((e.target as HTMLElement).tagName === 'TEXTAREA' || (e.target as HTMLElement).closest('footer')) return;
    if (this.ready()) {
      e.preventDefault();
      void this.save();
    }
  }

  protected async save() {
    const t = this.target();
    if (!t || !this.ready() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const reason = this.reason().trim() || undefined;
      // Tell the server who held it when this popup showed it, so a move by someone else meanwhile is refused.
      const seen = this.lead()?.holder?.id ?? null;
      if (this.mode() === 'recycle') await api.leads.recycle(this.c.leadId, t.id, reason, seen);
      else await api.leads.assign(this.c.leadId, t.id, reason, seen);
      this.registry.invalidate('leads', 'lead', 'dashboard', 'targets', 'notifications', 'counts');
      this.flash.show(this.i.t(this.mode() === 'assign' ? 'moveDlg.done.assign' : 'moveDlg.done.move', { name: t.name }));
      this.c.close('moved');
    } catch (e) {
      // Someone else moved it first, or the person was turned off: say so here and refresh the choices.
      // A 404 means the lead left this manager's reach in the meantime, usually moved by someone else.
      // A 403 is a permission answer (e.g. that person can't take it): show it as the server says.
      const gone = e instanceof ApiError && e.status === 404;
      const code = e instanceof ApiError && e.status === 409 ? (e.body as { code?: string } | null)?.code : undefined;
      const moved = code === 'HOLDER_CHANGED';
      this.error.set(
        gone ? this.i.t('moveDlg.gone') : moved ? this.movedText((e as ApiError).body) : code === 'USE_RECYCLE' ? null : errorMessage(e),
      );
      if (code === 'USE_RECYCLE') {
        this.registry.invalidate('leads', 'lead', 'dashboard', 'notifications');
        // Closed while this popup was open: it turns into Recycle, keeping the pick if they are a salesman.
        await api.leads.get(this.c.leadId).then((l) => this.lead.set(l), () => undefined);
        await this.loadTargets();
        return;
      }
      this.registry.invalidate('leads', 'lead', 'dashboard', 'notifications');
      if (moved) {
        // Show who has it now, so the manager can decide again from the real state.
        api.leads.get(this.c.leadId).then((l) => this.lead.set(l), () => undefined);
        this.to.set('');
      }
      if (!gone) void this.loadTargets();
    } finally {
      this.busy.set(false);
    }
  }
}

/** Opens the Move lead popup from anywhere. Resolves to 'moved' after a successful move. */
@Injectable({ providedIn: 'root' })
export class MoveLeadDialog {
  private readonly dialogs = inject(BrnDialogService);

  async open(lead: LeadSummary | string, mode: MoveMode = 'move'): Promise<'moved' | undefined> {
    const leadId = typeof lead === 'string' ? lead : lead.id;
    const ref = this.dialogs.open(MoveLeadDialogView, undefined, { leadId, lead: typeof lead === 'string' ? null : lead, mode }, {
      backdropClass: 'nv-dialog-backdrop',
      autoFocus: 'dialog',
      restoreFocus: true,
    });
    return (await firstValueFrom(ref.closed$)) === 'moved' ? 'moved' : undefined;
  }
}
