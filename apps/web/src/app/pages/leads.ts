import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  ASSIGNED_WINDOWS,
  LEAD_KINDS,
  LEAD_SOURCES,
  LEAD_STAGES,
  LEAD_STATUSES,
  PROPERTY_TYPES,
  RECYCLABLE_STATUSES,
  normalizePhone,
  type AssignedWindow,
  type LeadKind,
  type LeadSource,
  type LeadStage,
  type LeadStatus,
  type LeadSummary,
  type PropertyType,
} from '@nova/shared';
import { api, query } from '../core/api';
import { I18n } from '../core/i18n';
import { Session } from '../core/session';
import { MoveLeadDialog } from '../ui/move-lead-dialog';
import { ActionForm } from '../ui/action-form';
import { HlmCheckbox } from '../ui/hlm/checkbox';
import { Select, type SelectOption } from '../ui/select';
import { Icon } from '../ui/icons';
import { LeadText, nowSignal, ResponseClock } from '../ui/lead-bits';
import { Empty, Notice, OutcomeBadge, PageHeader, Stat } from '../ui/ui';

type TypeKey = 'ALL' | LeadKind;
/** A status chip: one of the lead statuses, or a bucket. */
type StatusKey = 'needs' | 'open' | 'closed' | Exclude<LeadStatus, 'NOT_INTERESTED' | 'DONE_DEAL'>;
const STATUS_CHIPS: StatusKey[] = ['needs', 'open', 'NEW', 'CALL_BACK', 'INTERESTED', 'MEETING', 'NOT_REACHABLE', 'RESERVATION', 'closed'];
const TYPES: TypeKey[] = ['ALL', 'FRESH', 'COLD'];
const PAGE = 50;
const REMEMBER = 'nv-my-leads';

interface View {
  type: TypeKey;
  status: StatusKey;
  q: string;
  propertyType: PropertyType | '';
  source: LeadSource | '';
  assigned: AssignedWindow | '';
}

/** Phones and portrait tablets: the lead opens on its own screen instead of beside the list. */
function narrowSignal() {
  const mq = window.matchMedia('(max-width: 1023.98px)');
  const s = signal(mq.matches);
  const on = () => s.set(mq.matches);
  mq.addEventListener('change', on);
  inject(DestroyRef).onDestroy(() => mq.removeEventListener('change', on));
  return s.asReadonly();
}

/**
 * The salesman's screen. Filter by type (All, Fresh, Cold calls) and status, with counts that always match the list,
 * search every lead they hold (closed ones too), and work the selected lead. The filters live in the URL.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, NgTemplateOutlet, CdkTrapFocus, ActionForm, Empty, Icon, Notice, OutcomeBadge, PageHeader, ResponseClock, Select, Stat],
  host: { class: 'contents' },
  template: `
    @if (narrow() && current(); as c) {
      <!-- Phone: the lead on its own screen, with Call, WhatsApp and Record outcome in reach of the thumb. -->
      <div class="-mx-4 -mt-[96px] flex flex-col pb-24">
        <!-- Covers the app's top bar: on this screen the back arrow, the name and the clock are the header. -->
        <div class="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-line bg-surface px-2">
          <button type="button" class="grid h-11 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken" [attr.aria-label]="i.t('leads.back')" (click)="back()">
            <nv-icon name="arrow-left" />
          </button>
          <h2 id="lead-name" class="m-0 min-w-0 flex-1 truncate text-lg font-semibold">{{ c.client.name }}</h2>
          <nv-clock [deadline]="c.clockDeadline" [assignedAt]="c.assignedAt" [bar]="false" />
        </div>
        <div class="flex flex-col gap-4 px-4 pt-4">
          <ng-container [ngTemplateOutlet]="leadBody" [ngTemplateOutletContext]="{ $implicit: c }" />
        </div>
      </div>
      <div class="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-line bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <a [href]="tel(c.client.phone)" class="btn btn-primary h-12 flex-1 px-2 whitespace-nowrap"><nv-icon name="phone" />{{ i.t('leads.call') }}</a>
        <a [href]="wa(c.client.phone)" target="_blank" rel="noopener noreferrer" class="btn h-12 flex-1 bg-[#1f8a4c] px-2 whitespace-nowrap text-white hover:opacity-90"><nv-icon name="message" />{{ i.t('leads.whatsapp') }}</a>
        <button type="button" class="btn btn-secondary h-12 flex-[1.4] px-2 whitespace-nowrap" (click)="sheet.set(true)">{{ i.t('leads.record') }}</button>
      </div>
      @if (sheet()) {
        <div class="nv-drawer-backdrop fixed inset-0 z-40 bg-black/45" aria-hidden="true" (click)="sheet.set(false)"></div>
        <section
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="i.t('leads.record')"
          cdkTrapFocus
          [cdkTrapFocusAutoCapture]="true"
          (keydown.escape)="sheet.set(false)"
          class="nv-sheet fixed inset-x-0 bottom-0 z-50 max-h-[88dvh] overflow-y-auto rounded-t-[18px] bg-surface px-4 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-xl"
        >
          <div class="mb-3 flex items-center justify-between">
            <h3 class="m-0 text-base font-semibold">{{ i.t('leads.record') }}</h3>
            <button type="button" class="grid h-11 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink" [attr.aria-label]="i.t('common.close')" (click)="sheet.set(false)"><nv-icon name="x" /></button>
          </div>
          @for (id of [c.id]; track id) {
            <nv-action-form [lead]="c" (saved)="savedOnPhone($event)" />
          }
        </section>
      }
    } @else {
      @if (!narrow()) {
        <nv-page-header [title]="i.t('leads.title')" [subtitle]="i.t('leads.subtitle')" />
      }
      @let p = perf.data();
      @if (confirmation(); as text) {
        <nv-notice tone="success">{{ text }}</nv-notice>
      }
      @if (narrow()) {
        <!-- Phone: one compact strip, so the first lead shows without scrolling. -->
        <section class="nv-chips -mx-4 -mt-10 -mb-6 flex snap-x scroll-px-4 gap-2 overflow-x-auto border-b border-line bg-surface px-4 py-2.5" aria-label="Today">
          <div class="flex shrink-0 snap-start flex-col justify-center rounded-[10px] border border-line px-3 py-1.5">
            <span class="text-xs text-ink-muted">{{ i.t('leads.interestedToday') }}</span>
            <span class="tabular font-semibold" [class.text-positive]="p && p.today.interested >= p.target.interestedPerDay">{{ p?.today?.interested ?? '—' }} <span class="text-xs font-normal text-ink-muted">/ {{ p?.target?.interestedPerDay ?? '—' }}</span></span>
          </div>
          <div class="flex shrink-0 snap-start flex-col justify-center rounded-[10px] border border-line px-3 py-1.5">
            <span class="text-xs text-ink-muted">{{ i.t('leads.meetingsWeek') }}</span>
            <span class="tabular font-semibold" [class.text-positive]="p && p.week.meeting >= p.target.meetingsPerWeek">{{ p?.week?.meeting ?? '—' }} <span class="text-xs font-normal text-ink-muted">/ {{ p?.target?.meetingsPerWeek ?? '—' }}</span></span>
          </div>
          <div class="flex shrink-0 snap-start flex-col justify-center rounded-[10px] border border-line px-3 py-1.5">
            <span class="text-xs text-ink-muted">{{ i.t('leads.callbacksToday') }}</span>
            <span class="tabular font-semibold text-clock-ink">{{ counts.data()?.callbacks ?? '—' }}</span>
          </div>
        </section>
      } @else {
      <section class="grid grid-cols-4 gap-4" aria-label="Today">
        <nv-stat
          [label]="i.t('leads.interestedToday')"
          [value]="p?.today?.interested ?? '—'"
          [of]="p?.target?.interestedPerDay"
          [progress]="p ? p.today.interested / max1(p.target.interestedPerDay) : 0"
          [tone]="p && p.today.interested >= p.target.interestedPerDay ? 'positive' : undefined"
          [hint]="p && p.today.interested >= p.target.interestedPerDay ? i.t('common.targetMet') : null"
        />
        <nv-stat
          [label]="i.t('leads.meetingsWeek')"
          [value]="p?.week?.meeting ?? '—'"
          [of]="p?.target?.meetingsPerWeek"
          [progress]="p ? p.week.meeting / max1(p.target.meetingsPerWeek) : 0"
          [tone]="p && p.week.meeting >= p.target.meetingsPerWeek ? 'positive' : undefined"
          [hint]="p && p.week.meeting >= p.target.meetingsPerWeek ? i.t('common.targetMet') : null"
        />
        <nv-stat [label]="i.t('leads.callbacksToday')" [value]="counts.data()?.callbacks ?? '—'" tone="clock" [hint]="nextCallback()" />
        <nv-stat [label]="i.t('leads.avgFirst')" [value]="p?.avgResponseMinutes != null ? p!.avgResponseMinutes + ' ' + i.t('common.min') : '—'" />
      </section>
      }

      <div class="flex flex-wrap items-start gap-6">
        <section class="panel min-w-0 flex-[1_1_420px] max-lg:-mx-4 max-lg:rounded-none max-lg:border-x-0" aria-label="Lead list">
          <!-- Type, then status: pinned under the top bar on a phone while the list scrolls. -->
          <div class="flex flex-col gap-3 border-b border-line px-4 pt-3 pb-3 max-lg:sticky max-lg:top-14 max-lg:z-10 max-lg:bg-surface">
            <div class="flex items-center gap-2">
              <div role="radiogroup" [attr.aria-label]="i.t('leads.typeLabel')" class="flex flex-1 rounded-[10px] bg-sunken p-1">
                @for (t of types; track t) {
                  <button
                    type="button"
                    role="radio"
                    [attr.aria-checked]="view().type === t"
                    (click)="set({ type: t })"
                    class="h-9 flex-1 cursor-pointer rounded-lg border-0 px-2 text-sm font-semibold whitespace-nowrap"
                    [class]="view().type === t ? 'bg-surface text-ink shadow-sm' : 'bg-transparent text-ink-muted hover:text-ink'"
                  >
                    {{ i.t('leads.type' + t) }} <span class="tabular font-normal">{{ typeCount(t) }}</span>
                  </button>
                }
              </div>
              <button type="button" class="grid h-9 w-9 shrink-0 cursor-help place-items-center rounded-full border-0 bg-transparent text-ink-muted" [attr.aria-label]="i.t('leads.aboutTypes')" [title]="typeHint()" (click)="showHint.set(!showHint())">
                <nv-icon name="info" />
              </button>
            </div>
            @if (showHint()) {
              <p class="m-0 text-[13px] text-ink-muted">{{ typeHint() }}</p>
            }
            <div role="radiogroup" [attr.aria-label]="i.t('leads.statusLabel')" class="nv-chips -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 lg:flex-wrap">
              @for (st of statuses(); track st) {
                @let n = statusCount(st);
                <button
                  type="button"
                  role="radio"
                  [attr.aria-checked]="view().status === st"
                  (click)="set({ status: st })"
                  class="h-9 shrink-0 cursor-pointer rounded-full border px-3 text-sm font-semibold whitespace-nowrap"
                  [class]="chipClass(st, n)"
                >
                  {{ chipLabel(st) }} <span class="tabular font-normal">{{ n }}</span>
                </button>
              }
            </div>
            <div class="relative flex gap-2">
              <label class="relative flex-1">
                <span class="sr-only">{{ i.t('leads.searchMine') }}</span>
                <nv-icon name="search" class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted" />
                <input class="input w-full ps-9" type="search" [placeholder]="i.t('leads.searchMine')" [ngModel]="view().q" (ngModelChange)="search($event)" />
              </label>
              <button type="button" class="btn btn-secondary shrink-0" [attr.aria-expanded]="filtersOpen()" aria-controls="lead-filters" (click)="filtersOpen.set(!filtersOpen())">
                <nv-icon name="filter" />{{ activeFilters() ? i.t('leads.filtersN', { n: activeFilters() }) : i.t('leads.filters') }}
              </button>
              @if (filtersOpen()) {
                <div class="fixed inset-0 z-40 bg-black/45 lg:hidden" aria-hidden="true" (click)="filtersOpen.set(false)"></div>
                <div
                  id="lead-filters"
                  role="dialog"
                  [attr.aria-label]="i.t('leads.filters')"
                  cdkTrapFocus
                  [cdkTrapFocusAutoCapture]="true"
                  (keydown.escape)="filtersOpen.set(false)"
                  class="z-50 flex flex-col gap-3 bg-surface p-4 shadow-xl max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:rounded-t-[18px] max-lg:pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:absolute lg:end-0 lg:top-12 lg:w-80 lg:rounded-[14px] lg:border lg:border-line"
                >
                  <div class="flex items-center justify-between">
                    <h3 class="m-0 text-base font-semibold">{{ i.t('leads.filters') }}</h3>
                    <button type="button" class="-me-2 grid h-11 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.close')" (click)="filtersOpen.set(false)"><nv-icon name="x" /></button>
                  </div>
                  <label class="field">{{ i.t('leads.lookingFor') }}<nv-select [options]="typeOptions" [ngModel]="view().propertyType" (ngModelChange)="set({ propertyType: $event })" /></label>
                  <label class="field">{{ i.t('common.source') }}<nv-select [options]="sourceOptions" [ngModel]="view().source" (ngModelChange)="set({ source: $event })" /></label>
                  <label class="field">{{ i.t('leads.assignedWhen') }}<nv-select [options]="assignedOptions" [ngModel]="view().assigned" (ngModelChange)="set({ assigned: $event })" /></label>
                  <div class="mt-1 flex justify-between gap-2">
                    <button type="button" class="btn btn-ghost" [disabled]="!activeFilters()" (click)="set({ propertyType: '', source: '', assigned: '' })">{{ i.t('leads.clearFilters') }}</button>
                    <button type="button" class="btn btn-primary" (click)="filtersOpen.set(false)">{{ i.t('leads.showN', { n: listTotal() }) }}</button>
                  </div>
                </div>
              }
            </div>
          </div>
          @if (!leads.data()) {
            <nv-empty>{{ i.t('common.loading') }}</nv-empty>
          } @else if (!rows().length) {
            <nv-empty>
              {{ filtered() ? i.t('leads.noMatch') : i.t('leads.empty') }}
              @if (elsewhere(); as other) {
                <button type="button" class="btn btn-secondary mt-3" (click)="set({ status: other.st })">
                  {{ i.t('leads.matchIn', { n: other.n, chip: chipLabel(other.st) }) }}
                </button>
              }
            </nv-empty>
          } @else {
            <ul class="m-0 list-none p-0">
              @for (l of rows(); track l.id) {
                <li>
                  <button
                    type="button"
                    (click)="open(l.id)"
                    [attr.aria-current]="!narrow() && current()?.id === l.id ? 'true' : null"
                    class="flex min-h-16 w-full cursor-pointer items-center gap-3 border-0 border-b border-line px-4 py-3 text-start text-ink"
                    [class]="!narrow() && current()?.id === l.id ? 'bg-action-soft' : 'bg-transparent hover:bg-sunken'"
                  >
                    <div class="min-w-0 flex-1">
                      <div class="truncate font-semibold">{{ l.client.name }}</div>
                      <div class="flex min-w-0 gap-1 text-[13px] leading-5 text-ink-muted">
                        <span class="truncate">{{ want(l) }}</span>
                        @if (l.budgetMin || l.budgetMax) {
                          <span class="shrink-0 whitespace-nowrap">· <bdi dir="ltr">{{ txt.budget(l) }}</bdi></span>
                        }
                      </div>
                      <div class="flex min-w-0 gap-1 text-xs leading-[18px] text-ink-muted"><span class="min-w-0 truncate">{{ txt.source(l) }}</span><span aria-hidden="true">·</span><span class="shrink-0 whitespace-nowrap">{{ when(l) }}</span></div>
                    </div>
                    @if (l.clockDeadline) {
                      <nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" />
                    } @else if (l.status !== 'NEW') {
                      <nv-outcome [status]="l.status" />
                    } @else {
                      <span class="text-xs text-ink-muted">{{ i.t('clock.noClock') }}</span>
                    }
                  </button>
                </li>
              }
            </ul>
            @if (rows().length < listTotal()) {
              <div class="p-3 text-center">
                <button type="button" class="btn btn-secondary" [disabled]="leads.loading()" (click)="page.set(page() + 1)">{{ i.t('leads.loadMore') }}</button>
              </div>
            }
          }
        </section>

        @if (!narrow() && current(); as c) {
          <section class="panel flex min-w-0 flex-[1.4_1_480px] flex-col gap-5 p-6" aria-labelledby="lead-name">
            <div class="flex flex-wrap items-start gap-3">
              <div class="flex-[1_1_220px]">
                <h2 id="lead-name" class="m-0 text-lg leading-7 font-semibold">{{ c.client.name }}</h2>
                <div class="text-ink-muted"><span dir="ltr">{{ c.client.phone }}</span> · {{ i.t('leads.assignedBy', { ago: i.ago(c.assignedAt) }) }}</div>
              </div>
              <nv-clock [deadline]="c.clockDeadline" [assignedAt]="c.assignedAt" [bar]="false" />
              <div class="flex shrink-0 gap-2">
                <a [href]="tel(c.client.phone)" class="btn btn-primary"><nv-icon name="phone" />{{ i.t('leads.callClient') }}</a>
                <a [href]="wa(c.client.phone)" target="_blank" rel="noopener noreferrer" class="btn bg-[#1f8a4c] text-white hover:opacity-90"><nv-icon name="message" />{{ i.t('leads.whatsapp') }}</a>
              </div>
            </div>
            <ng-container [ngTemplateOutlet]="leadBody" [ngTemplateOutletContext]="{ $implicit: c, desktop: true }" />
            @for (id of [c.id]; track id) {
              <nv-action-form [lead]="c" (saved)="confirm($event)" />
            }
          </section>
        }
      </div>
    }

    <ng-template #leadBody let-c let-desktop="desktop">
      @if (!desktop) {
        <div class="text-ink-muted"><span dir="ltr">{{ c.client.phone }}</span> · {{ i.t('leads.assignedBy', { ago: i.ago(c.assignedAt) }) }}</div>
      }
      <dl class="m-0 grid grid-cols-3 gap-x-5 gap-y-3 rounded-lg bg-sunken p-4 max-sm:grid-cols-2">
        @for (row of info(); track row[0]) {
          <div>
            <dt class="text-[13px] text-ink-muted">{{ row[0] }}</dt>
            <dd class="m-0 font-semibold">{{ row[1] }}</dd>
          </div>
        }
      </dl>
      @if (c.note) {
        <p class="m-0 text-ink-muted [unicode-bidi:plaintext]">{{ c.note }}</p>
      }
      @if (detail.data()?.id === c.id && detail.data()!.lastOwnAction; as own) {
        <div class="rounded-lg border border-line p-4">
          <div class="text-sm font-semibold">{{ i.t('leads.lastAction') }} · {{ i.t('actions.' + own.action) }}, {{ i.dt(own.createdAt) }}</div>
          @if (own.note) {
            <p class="m-0 mt-1 text-sm whitespace-pre-line text-ink-muted [unicode-bidi:plaintext]">{{ own.note }}</p>
          }
        </div>
      }
    </ng-template>
  `,
})
export class MyLeadsPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly narrow = narrowSignal();
  protected readonly types = TYPES;
  protected readonly confirmation = signal<string | null>(null);
  protected readonly filtersOpen = signal(false);
  protected readonly showHint = signal(false);
  protected readonly sheet = signal(false);
  protected readonly page = signal(1);
  private confirmTimer?: ReturnType<typeof setTimeout>;

  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  /** Type, status, search and Filters, read from the URL so Back returns to the same list. */
  protected readonly view = computed<View>(() => {
    const q = this.params();
    const pick = <T extends string>(k: string, ok: readonly T[], dflt: T): T => (ok.includes(q.get(k) as T) ? (q.get(k) as T) : dflt);
    return {
      type: pick('type', TYPES, 'ALL'),
      status: pick('status', STATUS_CHIPS, 'open'),
      q: q.get('q') ?? '',
      propertyType: pick('pt', PROPERTY_TYPES, '' as PropertyType),
      source: pick('src', LEAD_SOURCES, '' as LeadSource),
      assigned: pick('when', ASSIGNED_WINDOWS, '' as AssignedWindow),
    };
  });
  protected readonly selected = computed(() => this.params().get('lead'));

  private readonly filters = computed(() => {
    const v = this.view();
    return { q: v.q || undefined, propertyType: v.propertyType || undefined, source: v.source || undefined, assigned: v.assigned || undefined };
  });
  protected readonly activeFilters = computed(() => [this.view().propertyType, this.view().source, this.view().assigned].filter(Boolean).length);
  protected readonly filtered = computed(() => !!this.activeFilters() || !!this.view().q);

  protected readonly counts = query(() => ['counts', this.filters()], () => api.leads.counts(this.filters()), { refreshMs: 30_000 });
  protected readonly leads = query(
    () => ['leads', 'mine', this.view().type, this.view().status, this.filters(), this.page()],
    () => {
      const v = this.view();
      const st = v.status;
      return api.leads.list({
        view: 'myLeads',
        kind: v.type === 'ALL' ? undefined : v.type,
        status: st === 'needs' || st === 'open' || st === 'closed' ? undefined : st,
        needsAction: st === 'needs' || undefined,
        open: st === 'open' || undefined,
        closed: st === 'closed' || undefined,
        limit: PAGE * this.page(),
        ...this.filters(),
      });
    },
    { refreshMs: 30_000 },
  );
  protected readonly detail = query(() => (this.current() ? ['lead', this.current()!.id] : null), (k) => api.leads.get(String(k[1])));
  protected readonly perf = query(() => ['perf', 'me'], () => api.performance.me());
  protected readonly rules = query(() => ['rules'], () => api.settings.rules());
  protected readonly callbacks = query(() => ['leads', 'callbacks'], () => api.leads.list({ view: 'callbacks' }));

  protected readonly rows = computed(() => this.leads.data() ?? []);
  /** The selected lead; on a laptop the first one stands in until another is picked. */
  protected readonly current = computed(() => {
    const list = this.rows();
    const hit = list.find((l) => l.id === this.selected());
    return hit ?? (this.narrow() ? null : (list[0] ?? null));
  });
  private readonly block = computed(() => this.counts.data()?.[this.view().type]);
  /** A search or filter found nothing under this chip: point to the chip that has matches, e.g. Closed. */
  protected readonly elsewhere = computed(() => {
    if (!this.filtered() || this.rows().length || !this.counts.data()) return null;
    const cur = this.view().status;
    const order: StatusKey[] = ['open', 'closed', ...STATUS_CHIPS.filter((x) => x !== 'open' && x !== 'closed' && x !== 'needs')];
    const st = order.find((x) => x !== cur && this.statusCount(x) > 0);
    return st ? { st, n: this.statusCount(st) } : null;
  });
  protected readonly listTotal = computed(() => this.statusCount(this.view().status));
  /** Needs action now hides at 0; every other chip stays, greyed, so the row doesn't jump. */
  protected readonly statuses = computed(() => STATUS_CHIPS.filter((s) => s !== 'needs' || (this.block()?.needsAction ?? 0) > 0));
  protected readonly typeHint = computed(() =>
    this.i.t('leads.typesHint', { n: this.rules.data()?.clockMinutes ?? 15 }),
  );
  protected readonly nextCallback = computed(() => {
    const cb = this.callbacks.data()?.[0];
    return cb ? `${this.i.dt(cb.callbackAt)}, ${cb.client.name}` : null;
  });
  protected readonly info = computed<Array<[string, string]>>(() => {
    const c = this.current();
    if (!c) return [];
    const t = this.i.t;
    return [
      [t('leads.lookingFor'), c.propertyType ? t(`types.${c.propertyType}`) : '—'],
      [t('leads.budget'), this.txt.budget(c)],
      [t('common.source'), this.txt.source(c)],
      [t('leads.project'), c.project ?? '—'],
      [t('leads.developer'), c.developer ?? '—'],
      [t('leads.roomsBaths'), `${c.rooms ?? '—'}, ${c.bathrooms ?? '—'}`],
    ];
  });

  protected readonly typeOptions: SelectOption[] = [{ value: '', label: this.i.t('leads.anyType') }, ...PROPERTY_TYPES.map((t) => ({ value: t, label: this.i.t('types.' + t) }))];
  protected readonly sourceOptions: SelectOption[] = [{ value: '', label: this.i.t('leads.anySource') }, ...LEAD_SOURCES.map((s) => ({ value: s, label: this.i.t('sources.' + s) }))];
  protected readonly assignedOptions: SelectOption[] = [
    { value: '', label: this.i.t('leads.anyTime') },
    ...ASSIGNED_WINDOWS.map((w) => ({ value: w, label: this.i.t('leads.assigned' + w) })),
  ];

  constructor() {
    // Coming back with a bare URL brings back the salesman's last filters.
    if (!this.route.snapshot.queryParamMap.keys.length) {
      try {
        const saved = JSON.parse(localStorage.getItem(REMEMBER) ?? 'null') as Record<string, string> | null;
        if (saved && Object.keys(saved).length) void this.router.navigate([], { relativeTo: this.route, queryParams: saved, replaceUrl: true });
      } catch {
        /* nothing saved */
      }
    }
    // Back on a phone (our button or the browser's): when a lead screen closes, put the list where it was.
    // Only the change from "a lead is open" to "no lead" restores, so nothing on the way in can use it up.
    let wasOpen = false;
    effect(() => {
      const open = !!this.selected();
      if (open) {
        wasOpen = true;
        return;
      }
      if (!wasOpen || !this.leads.data() || this.listScroll == null) return;
      wasOpen = false;
      const y = this.listScroll;
      this.listScroll = null;
      // The rows can take a few frames to be back at full height: keep trying briefly until the page can reach y.
      let tries = 0;
      const put = () => {
        window.scrollTo({ top: y, behavior: 'instant' });
        if (Math.abs(window.scrollY - y) > 2 && ++tries < 30) requestAnimationFrame(put);
      };
      requestAnimationFrame(put);
    });
    effect(() => {
      const q = this.params();
      const keep: Record<string, string> = {};
      for (const k of ['type', 'status', 'q', 'pt', 'src', 'when']) if (q.get(k)) keep[k] = q.get(k)!;
      localStorage.setItem(REMEMBER, JSON.stringify(keep));
    });
  }

  protected typeCount(t: TypeKey) {
    return this.counts.data()?.[t]?.open ?? 0;
  }
  protected statusCount(st: StatusKey) {
    const b = this.block();
    if (!b) return 0;
    if (st === 'needs') return b.needsAction;
    if (st === 'open') return b.open;
    if (st === 'closed') return b.closed;
    return b.byStatus[st];
  }
  protected chipLabel(st: StatusKey) {
    if (st === 'needs') return this.i.t('leads.needsAction');
    if (st === 'open') return this.i.t('leads.allOpen');
    if (st === 'closed') return this.i.t('leads.closed');
    return this.i.t('actions.' + st);
  }
  protected chipClass(st: StatusKey, n: number) {
    const on = this.view().status === st;
    if (st === 'needs') return on ? 'border-urgent bg-urgent text-urgent-ink' : 'border-urgent bg-surface text-urgent';
    if (on) return 'border-action bg-action text-action-ink';
    if (!n || st === 'closed') return 'border-line bg-surface text-ink-muted';
    return 'border-line-strong bg-surface text-ink hover:bg-sunken';
  }
  /** Type · rooms, and the project too on a laptop. The budget sits beside it and is never cut off. */
  protected want(l: LeadSummary) {
    const parts = [l.propertyType ? this.i.t(`types.${l.propertyType}`) : this.i.t('common.request')];
    if (l.rooms) parts.push(`${l.rooms} ${this.i.t('intake.rooms').toLowerCase()}`);
    if (l.project && !this.narrow()) parts.push(l.project);
    return parts.join(' · ');
  }
  protected when(l: LeadSummary) {
    if (l.status === 'CALL_BACK' && l.callbackAt) return this.i.t('leads.callbackAt', { at: this.i.dt(l.callbackAt) });
    return this.i.ago(l.assignedAt);
  }

  /** Change the filters. Each change starts the list from the top. */
  protected set(patch: Partial<View>) {
    const v = { ...this.view(), ...patch };
    this.page.set(1);
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: {
        type: v.type === 'ALL' ? null : v.type,
        status: v.status === 'open' ? null : v.status,
        q: v.q || null,
        pt: v.propertyType || null,
        src: v.source || null,
        when: v.assigned || null,
        lead: null,
      },
      queryParamsHandling: 'merge',
    });
  }
  private searchTimer?: ReturnType<typeof setTimeout>;
  protected search(q: string) {
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.set({ q: q.trim() }), 250);
  }
  /** On a phone the lead gets its own screen, and Back returns to the same list. */
  /** Where the phone list was scrolled to when a lead opened, so Back lands on the same spot. */
  private listScroll: number | null = null;
  protected open(id: string) {
    if (this.narrow()) this.listScroll = window.scrollY;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { lead: id }, queryParamsHandling: 'merge', replaceUrl: !this.narrow() });
  }
  protected back() {
    this.sheet.set(false);
    if (window.history.length > 1 && this.narrow()) window.history.back();
    else void this.router.navigate([], { relativeTo: this.route, queryParams: { lead: null }, queryParamsHandling: 'merge' });
  }
  protected savedOnPhone(text: string) {
    this.sheet.set(false);
    this.back();
    this.confirm(text);
  }
  protected confirm(text: string) {
    this.confirmation.set(text);
    clearTimeout(this.confirmTimer);
    this.confirmTimer = setTimeout(() => this.confirmation.set(null), 8000);
  }
  protected max1 = (n: number) => Math.max(1, n);
  protected tel = (phone: string) => `tel:${phone.replace(/\s/g, '')}`;
  protected wa = (phone: string) => `https://wa.me/${normalizePhone(phone)}`;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, HlmCheckbox, OutcomeBadge, PageHeader, ResponseClock, Select],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('allLeads.title')" [subtitle]="i.t('allLeads.subtitle')" />
    <div class="flex flex-wrap items-end gap-3">
      <input class="input w-64" type="search" [placeholder]="i.t('common.search')" [attr.aria-label]="i.t('common.search')" [(ngModel)]="q" />
      <nv-select class="w-48" [ariaLabel]="i.t('common.status')" [options]="statusOptions" [(ngModel)]="status" />
      <nv-select class="w-48" [ariaLabel]="i.t('common.stage')" [options]="stageOptions" [(ngModel)]="stage" />
      <nv-select class="w-44" [ariaLabel]="i.t('intake.kind')" [options]="kindOptions" [(ngModel)]="kind" />
      <label class="flex h-10 cursor-pointer items-center gap-2"><hlm-checkbox [(ngModel)]="overdue" />{{ i.t('manage.overdueNow') }}</label>
    </div>
    <section class="panel overflow-hidden">
      @if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t('common.noData') }}</nv-empty>
      } @else {
        <div class="overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('common.client') }}</th>
                <th>{{ i.t('common.status') }}</th>
                <th>{{ i.t('common.holder') }}</th>
                <th>{{ i.t('common.clock') }}</th>
                <th>{{ i.t('common.added') }}</th>
                @if (canMove()) {
                  <th><span class="sr-only">{{ i.t('common.moveLead') }}</span></th>
                }
              </tr>
            </thead>
            <tbody>
              @for (l of list.data(); track l.id) {
                <tr>
                  <td>
                    <a [routerLink]="['/lead', l.id]" class="font-semibold text-action">{{ l.client.name }}</a>
                    <span class="block text-[13px] text-ink-muted">{{ txt.want(l) }}</span>
                  </td>
                  <td><nv-outcome [status]="l.status" /></td>
                  <td>
                    {{ l.holder?.name ?? '—' }}
                    <span class="block text-xs text-ink-muted">{{ i.t('stages.' + l.stage) }}{{ l.team ? ' · ' + l.team.name : '' }}</span>
                  </td>
                  <td>
                    @if (l.clockDeadline) {
                      <nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" />
                    } @else {
                      —
                    }
                  </td>
                  <td class="text-ink-muted">{{ txt.source(l) }}<span class="block text-xs">{{ i.ago(l.createdAt) }}</span></td>
                  @if (canMove()) {
                    <td class="text-end">
                      @if (l.holder && l.stage !== 'OPERATIONS' && (!closed(l) || canRecycle())) {
                        <button type="button" class="btn btn-secondary h-9 px-3 text-[13px]" [attr.aria-label]="i.t('common.moveLead') + ': ' + l.client.name" (click)="mover.open(l, closed(l) ? 'recycle' : 'move')">
                          {{ closed(l) ? i.t('common.recycle') : i.t('common.moveLead') }}
                        </button>
                      }
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class AllLeadsPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly s = inject(Session);
  protected readonly mover = inject(MoveLeadDialog);
  /** Managers move leads; Operations and Finance only look. The server still decides who can receive it. */
  protected readonly canMove = computed(() => this.s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'));
  protected closed = (l: LeadSummary) => RECYCLABLE_STATUSES.includes(l.status);
  private readonly rules = query(() => (this.canMove() ? ['rules'] : null), () => api.settings.rules());
  protected readonly canRecycle = computed(() => this.s.has('CEO', ...(this.rules.data()?.recycleRoles ?? [])));
  protected readonly statusOptions: SelectOption[] = [
    { value: '', label: `${this.i.t('common.status')}: ${this.i.t('common.all')}` },
    ...LEAD_STATUSES.map((s) => ({ value: s, label: this.i.t('actions.' + s) })),
  ];
  protected readonly stageOptions: SelectOption[] = [
    { value: '', label: `${this.i.t('common.stage')}: ${this.i.t('common.all')}` },
    ...LEAD_STAGES.map((s) => ({ value: s, label: this.i.t('stages.' + s) })),
  ];
  protected readonly kindOptions: SelectOption[] = [
    { value: '', label: `${this.i.t('intake.kind')}: ${this.i.t('common.all')}` },
    ...LEAD_KINDS.map((k) => ({ value: k, label: k === 'FRESH' ? this.i.t('leads.fresh') : this.i.t('leads.cold') })),
  ];
  protected readonly q = signal('');
  protected readonly status = signal<LeadStatus | ''>('');
  protected readonly stage = signal<LeadStage | ''>('');
  protected readonly kind = signal<LeadKind | ''>('');
  protected readonly overdue = signal(false);
  protected readonly list = query(
    () => ['leads', 'all', this.q(), this.status(), this.stage(), this.kind(), this.overdue()],
    () =>
      api.leads.list({
        view: this.overdue() ? 'overdue' : 'all',
        q: this.q() || undefined,
        status: this.status() || undefined,
        stage: this.stage() || undefined,
        kind: this.kind() || undefined,
        limit: 200,
      }),
  );
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('callbacks.title')" [subtitle]="i.t('callbacks.subtitle')" />
    <section class="panel overflow-hidden">
      @if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!q.data()!.length) {
        <nv-empty>{{ i.t('callbacks.empty') }}</nv-empty>
      } @else {
        <div class="overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('callbacks.due') }}</th>
                <th>{{ i.t('common.client') }}</th>
                <th>{{ i.t('common.request') }}</th>
                <th>{{ i.t('common.phone') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (l of q.data(); track l.id) {
                @let late = isLate(l.callbackAt);
                <tr>
                  <td>
                    <span class="rounded-[4px] px-2 py-0.5 text-xs font-semibold" [class]="late ? 'bg-urgent text-urgent-ink' : 'bg-clock-soft text-clock-ink'">
                      {{ late ? i.t('callbacks.overdue') + ' · ' : '' }}{{ i.dt(l.callbackAt) }}
                    </span>
                  </td>
                  <td class="font-semibold"><a routerLink="/leads" class="text-ink">{{ l.client.name }}</a></td>
                  <td class="text-ink-muted">{{ txt.want(l) }}</td>
                  <td><a [href]="'tel:' + l.client.phone.replaceAll(' ', '')" dir="ltr" class="text-action">{{ l.client.phone }}</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class CallbacksPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly now = nowSignal();
  protected readonly q = query(() => ['leads', 'callbacks'], () => api.leads.list({ view: 'callbacks' }));
  protected isLate(at: string | null) {
    return !!at && new Date(at).getTime() < this.now();
  }
}
