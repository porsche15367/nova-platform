import { afterRenderEffect, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, type ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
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
  type AssignedWindow,
  type LeadKind,
  type LeadSource,
  type LeadStage,
  type LeadStatus,
  type LeadSummary,
  type PropertyType,
} from '@nova/shared';
import { api, debounced, pagedQuery, query } from '../core/api';
import { LoadMore } from '../ui/paging';
import { I18n } from '../core/i18n';
import { whatsappAnchor, whatsappLink } from '../core/whatsapp';
import { Session } from '../core/session';
import { LeadMoveAccess, MoveLeadDialog } from '../ui/move-lead-dialog';
import { ActionForm } from '../ui/action-form';
import { HlmCheckbox } from '../ui/hlm/checkbox';
import { Select, type SelectOption } from '../ui/select';
import { Flash } from '../ui/flash';
import { BidiText } from '../ui/ltr';
import { Icon } from '../ui/icons';
import { LeadText, nowSignal, ResponseClock } from '../ui/lead-bits';
import { MatchingUnits } from '../ui/matching-units';
import { RecordOutcome } from '../ui/record-outcome';
import { ReservationEnd } from '../ui/reservation-bits';
import { Empty, Notice, OutcomeBadge, PageHeader } from '../ui/ui';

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
  imports: [FormsModule, NgTemplateOutlet, CdkTrapFocus, ActionForm, BidiText, Empty, Icon, LoadMore, MatchingUnits, Notice, OutcomeBadge, PageHeader, RecordOutcome, ReservationEnd, ResponseClock, RouterLink, Select],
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
        <a [href]="wa(c.client.phone)" [target]="waA.target" [attr.rel]="waA.rel" [attr.title]="waA.desktop ? i.t('leads.waWebHint') : null" [attr.aria-description]="waA.desktop ? i.t('leads.waWebHint') : null" class="btn h-12 flex-1 bg-[#1f8a4c] px-2 whitespace-nowrap text-white hover:opacity-90"><nv-icon name="message" />{{ i.t('leads.whatsapp') }}</a>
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
    } @else if (narrow()) {
      @let p = perf.data();
      @if (confirmation(); as text) {
        <nv-notice tone="success">{{ text }}</nv-notice>
      }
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
        <a routerLink="/agenda" class="flex shrink-0 snap-start flex-col justify-center rounded-[10px] border border-line px-3 py-1.5 text-ink no-underline">
          <span class="text-xs text-ink-muted">{{ i.t('leads.callbacksToday') }} · {{ i.t('nav.agenda') }}</span>
          <span class="tabular font-semibold text-clock-ink">{{ counts.data()?.callbacks ?? '—' }}</span>
        </a>
      </section>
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
                  <ng-container [ngTemplateOutlet]="filterBody" />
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
            <nv-load-more [shown]="rows().length" [total]="listTotal()" [hasMore]="leads.hasMore()" [loading]="leads.loadingMore()" (more)="leads.loadMore()" />
          }
        </section>

      </div>
    } @else {
      <!-- Laptop: the list takes the full width; a lead opens in a drawer, and Record outcome in a dialog. -->
      <nv-page-header [title]="i.t('leads.title')" [subtitle]="i.t('leads.subtitle')" />
      @let p = perf.data();
      <section class="grid grid-cols-4 gap-3" aria-label="Today">
        <div class="flex flex-col justify-center rounded-[12px] border border-line bg-surface px-4 py-2.5">
          <span class="text-[13px] text-ink-muted">{{ i.t('leads.interestedToday') }}</span>
          <span class="tabular text-lg font-semibold" [class.text-positive]="p && p.today.interested >= p.target.interestedPerDay">{{ p?.today?.interested ?? '—' }} <span class="text-sm font-normal text-ink-muted">/ {{ p?.target?.interestedPerDay ?? '—' }}</span></span>
        </div>
        <div class="flex flex-col justify-center rounded-[12px] border border-line bg-surface px-4 py-2.5">
          <span class="text-[13px] text-ink-muted">{{ i.t('leads.meetingsWeek') }}</span>
          <span class="tabular text-lg font-semibold" [class.text-positive]="p && p.week.meeting >= p.target.meetingsPerWeek">{{ p?.week?.meeting ?? '—' }} <span class="text-sm font-normal text-ink-muted">/ {{ p?.target?.meetingsPerWeek ?? '—' }}</span></span>
        </div>
        <a routerLink="/agenda" class="flex min-w-0 flex-col justify-center rounded-[12px] border border-line bg-surface px-4 py-2.5 text-ink no-underline hover:border-line-strong">
          <span class="flex justify-between gap-2 text-[13px] text-ink-muted">{{ i.t('leads.callbacksToday') }}<span class="font-semibold text-action">{{ i.t('nav.agenda') }}</span></span>
          <span class="flex min-w-0 items-baseline gap-2"><span class="tabular text-lg font-semibold text-clock-ink">{{ counts.data()?.callbacks ?? '—' }}</span>
            @if (callbacks.data()?.[0]; as cb) {
              <span class="flex min-w-0 flex-col text-xs leading-4 text-ink-muted"><span class="truncate">{{ i.dt(cb.callbackAt) }}</span><span class="truncate">{{ cb.client.name }}</span></span>
            }
          </span>
        </a>
        <div class="flex flex-col justify-center rounded-[12px] border border-line bg-surface px-4 py-2.5">
          <span class="text-[13px] text-ink-muted">{{ i.t('leads.avgFirst') }}</span>
          <span class="tabular text-lg font-semibold">{{ p?.avgResponseMinutes != null ? i.dur(p!.avgResponseMinutes) : '—' }}</span>
        </div>
      </section>

      <section class="panel min-w-0" aria-label="Lead list">
        <!-- One toolbar row: type, search, Filters. -->
        <div class="flex items-center gap-3 px-4 pt-4 pb-1">
          <div role="radiogroup" [attr.aria-label]="i.t('leads.typeLabel')" class="flex shrink-0 rounded-[10px] bg-sunken p-1">
            @for (t of types; track t) {
              <button
                type="button"
                role="radio"
                [attr.aria-checked]="view().type === t"
                [title]="t === 'FRESH' ? typeHint() : ''"
                (click)="set({ type: t })"
                class="h-8 cursor-pointer rounded-lg border-0 px-3 text-sm font-semibold whitespace-nowrap"
                [class]="view().type === t ? 'bg-surface text-ink shadow-sm' : 'bg-transparent text-ink-muted hover:text-ink'"
              >
                {{ i.t('leads.type' + t) }} <span class="tabular font-normal">{{ typeCount(t) }}</span>
              </button>
            }
          </div>
          <label class="relative min-w-0 flex-1">
            <span class="sr-only">{{ i.t('leads.searchMine') }}</span>
            <nv-icon name="search" class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input class="input w-full ps-9" type="search" [placeholder]="i.t('leads.searchMine')" [ngModel]="view().q" (ngModelChange)="search($event)" />
          </label>
          <div class="relative shrink-0">
            <button type="button" class="btn btn-secondary" [attr.aria-expanded]="filtersOpen()" aria-controls="lead-filters" (click)="filtersOpen.set(!filtersOpen())">
              <nv-icon name="filter" />{{ activeFilters() ? i.t('leads.filtersN', { n: activeFilters() }) : i.t('leads.filters') }}
            </button>
            @if (filtersOpen()) {
              <div class="fixed inset-0 z-40" aria-hidden="true" (click)="filtersOpen.set(false)"></div>
              <div
                id="lead-filters"
                role="dialog"
                [attr.aria-label]="i.t('leads.filters')"
                cdkTrapFocus
                [cdkTrapFocusAutoCapture]="true"
                (keydown.escape)="filtersOpen.set(false)"
                class="nv-menu absolute end-0 top-12 z-50 flex w-80 flex-col gap-3 rounded-[14px] border border-line bg-surface p-4 shadow-xl"
              >
                <h3 class="m-0 text-base font-semibold">{{ i.t('leads.filters') }}</h3>
                <ng-container [ngTemplateOutlet]="filterBody" />
              </div>
            }
          </div>
        </div>

        <!-- Status: one row of tabs; what doesn't fit goes under More, so the row never wraps. -->
        <div class="relative border-b border-line px-2">
          <div #tabsBox role="radiogroup" [attr.aria-label]="i.t('leads.statusLabel')" class="flex items-end">
            @for (st of shownTabs(); track st) {
              @let n = statusCount(st);
              <button type="button" role="radio" [attr.aria-checked]="view().status === st" (click)="set({ status: st })" class="nv-tab" [class]="tabClass(st, view().status === st)">
                <ng-container [ngTemplateOutlet]="tabInner" [ngTemplateOutletContext]="{ $implicit: st, n }" />
              </button>
            }
            @if (moreTabs().length) {
              @let inMore = moreTabs().includes(view().status);
              <div class="relative" (keydown)="moreKey($event)">
                <button #moreBtn type="button" class="nv-tab" [class]="tabClass(view().status, inMore)" aria-haspopup="true" [attr.aria-expanded]="moreOpen()" (click)="toggleMore()">
                  @if (inMore) {
                    <ng-container [ngTemplateOutlet]="tabInner" [ngTemplateOutletContext]="{ $implicit: view().status, n: statusCount(view().status) }" />
                  } @else {
                    {{ i.t('leads.more') }}
                  }
                  <nv-icon name="chevron" [size]="14" />
                </button>
                @if (moreOpen()) {
                  <div class="fixed inset-0 z-40" aria-hidden="true" (click)="moreOpen.set(false)"></div>
                  <div #moreMenu class="nv-menu absolute end-0 top-full z-50 mt-1 flex min-w-48 flex-col rounded-[12px] border border-line bg-surface p-1 shadow-xl">
                    @for (st of moreTabs(); track st) {
                      <button
                        type="button"
                        role="radio"
                        [attr.aria-checked]="view().status === st"
                        (click)="pickMore(st)"
                        class="flex h-10 cursor-pointer items-center justify-between gap-3 rounded-lg border-0 px-3 text-start text-sm font-semibold"
                        [class]="view().status === st ? 'bg-action-soft text-action' : 'bg-transparent text-ink hover:bg-sunken'"
                      >
                        <ng-container [ngTemplateOutlet]="tabInner" [ngTemplateOutletContext]="{ $implicit: st, n: statusCount(st) }" />
                      </button>
                    }
                  </div>
                }
              </div>
            }
          </div>
          <!-- Measures every tab at its real width, so we know how many fit. -->
          <div aria-hidden="true" class="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
          <div #measure class="flex w-max">
            @for (st of statuses(); track st) {
              <span class="nv-tab"><ng-container [ngTemplateOutlet]="tabInner" [ngTemplateOutletContext]="{ $implicit: st, n: statusCount(st) }" /></span>
            }
            <span class="nv-tab">{{ i.t('leads.more') }}<nv-icon name="chevron" [size]="14" /></span>
          </div>
          </div>
        </div>
        @if (applied().length) {
          <div class="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
            @for (f of applied(); track f.key) {
              <button type="button" class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line-strong bg-surface ps-3 pe-2 text-[13px] font-semibold text-ink hover:bg-sunken" [attr.aria-label]="i.t('leads.removeFilter', { name: f.label })" (click)="removeFilter(f.key)">
                {{ f.label }}<nv-icon name="x" [size]="14" />
              </button>
            }
            <button type="button" class="btn btn-ghost btn-sm" (click)="set({ propertyType: '', source: '', assigned: '' })">{{ i.t('leads.clearAll') }}</button>
          </div>
        }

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
          <div class="relative overflow-x-auto">
            <table class="table-std 2xl:[&_td]:px-3 2xl:[&_th]:px-3 [&_td]:px-2 [&_th]:px-2">
              <thead>
                <tr>
                  <th>{{ i.t('common.client') }}</th>
                  <th>{{ i.t('leads.lookingFor') }}</th>
                  <th>{{ i.t('leads.budget') }}</th>
                  <th class="max-2xl:hidden">{{ i.t('common.source') }}</th>
                  <th>{{ i.t('common.status') }}</th>
                  <th class="max-xl:hidden">{{ i.t('leads.nextStep') }}</th>
                  <th><span class="sr-only">{{ i.t('leads.actionsCol') }}</span></th>
                </tr>
              </thead>
              <tbody>
                @for (l of rows(); track l.id) {
                  <tr class="h-14 cursor-pointer" [class.nv-row-on]="selected() === l.id" (click)="open(l.id)">
                    <td>
                      <button type="button" class="block max-w-[15rem] cursor-pointer truncate border-0 bg-transparent p-0 text-start font-semibold text-ink hover:underline" [attr.data-lead]="l.id" (click)="$event.stopPropagation(); open(l.id)">{{ l.client.name }}</button>
                      <span class="block text-[13px] text-ink-muted"><bdi dir="ltr">{{ l.client.phone }}</bdi></span>
                    </td>
                    <td>
                      <div class="max-w-[8.5rem] truncate xl:max-w-[13rem] 2xl:max-w-[18rem]">{{ want(l) }}</div>
                      <div class="max-w-[8.5rem] truncate text-[13px] text-ink-muted xl:max-w-[13rem] 2xl:hidden">{{ txt.source(l) }}</div>
                    </td>
                    <td class="whitespace-nowrap">
                      @if (l.budgetMin || l.budgetMax) {
                        <nv-bidi [text]="txt.budget(l)" />
                      } @else {
                        <span class="text-ink-muted">—</span>
                      }
                    </td>
                    <td class="max-2xl:hidden"><div class="max-w-[11rem] truncate text-ink-muted">{{ txt.source(l) }}</div></td>
                    <td class="whitespace-nowrap">
                      <nv-outcome [status]="l.status" />
                      @if (l.clockDeadline) {
                        <div class="mt-1"><nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" /></div>
                      }
                      @if (next(l); as nx) {
                        <span class="mt-0.5 block text-xs text-ink-muted xl:hidden">{{ nx }}</span>
                      }
                    </td>
                    <td class="text-[13px] max-xl:hidden"><div class="max-w-[8rem]">{{ next(l) ?? '—' }}</div></td>
                    <td class="whitespace-nowrap" (click)="$event.stopPropagation()">
                      <div class="flex items-center justify-end gap-1">
                        <a [href]="tel(l.client.phone)" class="grid h-9 w-9 place-items-center max-xl:hidden rounded-lg text-action hover:bg-sunken" [attr.aria-label]="i.t('leads.callName', { name: l.client.name })" [title]="i.t('leads.call')"><nv-icon name="phone" /></a>
                        <a [href]="wa(l.client.phone)" [target]="waA.target" [attr.rel]="waA.rel" class="grid h-9 w-9 place-items-center max-xl:hidden rounded-lg text-[#1f8a4c] hover:bg-sunken" [attr.aria-label]="i.t('leads.waName', { name: l.client.name })" [title]="waA.desktop ? i.t('leads.whatsapp') + ' · ' + i.t('leads.waWebHint') : i.t('leads.whatsapp')" [attr.aria-description]="waA.desktop ? i.t('leads.waWebHint') : null"><nv-icon name="message" /></a>
                        <button type="button" class="btn btn-primary btn-sm ms-1" (click)="record.set(l)">{{ i.t('leads.record') }}</button>
                      </div>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <nv-load-more class="border-t border-line" [shown]="rows().length" [total]="listTotal()" [hasMore]="leads.hasMore()" [loading]="leads.loadingMore()" (more)="leads.loadMore()" />
        }
      </section>

      @if (current(); as c) {
        <div class="nv-drawer-backdrop fixed inset-0 z-40 bg-black/25" aria-hidden="true" (click)="closeLead()"></div>
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="lead-name"
          cdkTrapFocus
          [cdkTrapFocusAutoCapture]="true"
          (keydown)="drawerKey($event)"
          class="nv-slide-in fixed inset-y-0 end-0 z-40 flex w-[480px] max-w-full flex-col overflow-y-auto border-s border-line bg-surface shadow-2xl"
        >
          <header class="sticky top-0 z-10 flex flex-col gap-3 border-b border-line bg-surface px-5 pt-4 pb-4">
            <div class="flex items-start gap-2">
              <div class="min-w-0 flex-1">
                <div class="flex min-w-0 items-center gap-2">
                  <h2 id="lead-name" class="m-0 truncate text-lg leading-7 font-semibold">{{ c.client.name }}</h2>
                  <nv-outcome [status]="c.status" />
                </div>
                <div class="text-sm text-ink-muted"><bdi dir="ltr">{{ c.client.phone }}</bdi> · {{ i.t('leads.assignedBy', { ago: i.ago(c.assignedAt) }) }}</div>
              </div>
              @if (position(); as pos) {
                <div class="flex shrink-0 items-center text-xs text-ink-muted" [title]="i.t('leads.keysHint')">
                  <span class="tabular me-1 whitespace-nowrap">{{ i.t('leads.position', pos) }}</span>
                  <button type="button" class="grid h-9 w-9 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-ink hover:bg-sunken disabled:cursor-default disabled:opacity-40" [disabled]="pos.n <= 1" [attr.aria-label]="i.t('leads.prevLead')" (click)="step(-1)"><nv-icon name="chevron" [size]="18" class="rotate-180" /></button>
                  <button type="button" class="grid h-9 w-9 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-ink hover:bg-sunken disabled:cursor-default disabled:opacity-40" [disabled]="pos.n >= pos.total" [attr.aria-label]="i.t('leads.nextLead')" (click)="step(1)"><nv-icon name="chevron" [size]="18" /></button>
                </div>
              }
              <button type="button" class="-me-2 grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.close')" (click)="closeLead()">
                <nv-icon name="x" />
              </button>
            </div>
            <div class="flex items-center gap-2">
              <a [href]="tel(c.client.phone)" class="btn btn-primary btn-sm whitespace-nowrap"><nv-icon name="phone" [size]="16" />{{ i.t('leads.call') }}</a>
              <a [href]="wa(c.client.phone)" [target]="waA.target" [attr.rel]="waA.rel" [attr.title]="waA.desktop ? i.t('leads.waWebHint') : null" [attr.aria-description]="waA.desktop ? i.t('leads.waWebHint') : null" class="btn btn-sm whitespace-nowrap bg-[#1f8a4c] text-white hover:opacity-90"><nv-icon name="message" [size]="16" />{{ i.t('leads.whatsapp') }}</a>
              <button type="button" class="btn btn-secondary btn-sm whitespace-nowrap" (click)="record.set(c)">{{ i.t('leads.record') }}</button>
              @if (c.clockDeadline) {
                <span class="ms-auto"><nv-clock [deadline]="c.clockDeadline" [assignedAt]="c.assignedAt" [bar]="false" /></span>
              }
            </div>
          </header>
          <div class="flex flex-col gap-4 px-5 py-4">
            <ng-container [ngTemplateOutlet]="leadBody" [ngTemplateOutletContext]="{ $implicit: c, desktop: true }" />
            @if (detail.data()?.id === c.id && detail.data()!.otherRequests.length) {
              <div>
                <h3 class="m-0 mb-2 text-[13px] font-medium text-ink-muted">{{ i.t('leads.otherRequests') }}</h3>
                <ul class="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                  @for (o of detail.data()!.otherRequests; track o.id) {
                    <li class="flex items-center gap-2">
                      <nv-outcome [status]="o.status" />
                      <span>{{ o.propertyType ? i.t('types.' + o.propertyType) : i.t('common.request') }}</span>
                      <span class="text-ink-muted">{{ o.holder?.name }}</span>
                    </li>
                  }
                </ul>
              </div>
            }
            <p class="m-0 text-xs text-ink-muted">{{ i.t('leads.keysHint') }}</p>
          </div>
        </section>
      }
      @if (record(); as r) {
        <nv-record-outcome [lead]="r" (saved)="recorded($event)" (closed)="record.set(null)" />
      }

      <ng-template #tabInner let-st let-n="n">
        {{ chipLabel(st) }}<span class="tabular rounded-full px-1.5 py-px text-xs font-semibold" [class]="pillClass(st)">{{ n }}</span>
      </ng-template>
    }

    <ng-template #filterBody>
      <label class="field">{{ i.t('leads.lookingFor') }}<nv-select [options]="typeOptions" [ngModel]="view().propertyType" (ngModelChange)="set({ propertyType: $event })" /></label>
      <label class="field">{{ i.t('common.source') }}<nv-select [options]="sourceOptions" [ngModel]="view().source" (ngModelChange)="set({ source: $event })" /></label>
      <label class="field">{{ i.t('leads.assignedWhen') }}<nv-select [options]="assignedOptions" [ngModel]="view().assigned" (ngModelChange)="set({ assigned: $event })" /></label>
      <div class="mt-1 flex justify-between gap-2">
        <button type="button" class="btn btn-ghost" [disabled]="!activeFilters()" (click)="set({ propertyType: '', source: '', assigned: '' })">{{ i.t('leads.clearFilters') }}</button>
        <button type="button" class="btn btn-primary" (click)="filtersOpen.set(false)">{{ i.t('leads.showN', { n: listTotal() }) }}</button>
      </div>
    </ng-template>

    <ng-template #leadBody let-c let-desktop="desktop">
      @if (!desktop) {
        <div class="text-ink-muted"><span dir="ltr">{{ c.client.phone }}</span> · {{ i.t('leads.assignedBy', { ago: i.ago(c.assignedAt) }) }}</div>
      }
      <dl class="m-0 grid gap-x-5 gap-y-3 rounded-lg bg-sunken p-4" [class]="desktop ? 'grid-cols-2' : 'grid-cols-3 max-sm:grid-cols-2'">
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
      @if (detail.data()?.id === c.id) {
        @for (r of detail.data()!.reservations; track r.dealId) {
          <div class="rounded-lg border border-line p-4">
            <div class="flex flex-wrap items-center gap-2 text-sm font-semibold">{{ i.t('reserve.title') }} · <bdi>{{ r.unit }}</bdi><nv-reservation-end [dealId]="r.dealId" [unit]="r.unit" [expiresOn]="r.expiresOn" [canExtend]="r.canExtend" /></div>
            @if (!r.canExtend) {
              <p class="m-0 mt-1 text-[13px] text-ink-muted">{{ i.t('reserve.askMore') }}</p>
            }
          </div>
        }
      }
      @if (detail.data()?.id === c.id && detail.data()!.lastOwnAction; as own) {
        <div class="rounded-lg border border-line p-4">
          <div class="text-sm font-semibold">{{ i.t('leads.lastAction') }} · {{ i.t('actions.' + own.action) }}{{ own.lostReason ? ' · ' + i.t('lost.reasons.' + own.lostReason) : '' }}, {{ i.dt(own.createdAt) }}</div>
          @if (own.note) {
            <p class="m-0 mt-1 text-sm whitespace-pre-line text-ink-muted [unicode-bidi:plaintext]">{{ own.note }}</p>
          }
        </div>
      }
      <nv-matching-units [lead]="c" [share]="true" />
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
  /** Laptop: the lead whose Record outcome dialog is open, and the More menu of status tabs. */
  protected readonly record = signal<LeadSummary | null>(null);
  protected readonly moreOpen = signal(false);
  private readonly flash = inject(Flash);
  private readonly tabsBox = viewChild<ElementRef<HTMLElement>>('tabsBox');
  private readonly measureBox = viewChild<ElementRef<HTMLElement>>('measure');
  private readonly moreBtn = viewChild<ElementRef<HTMLElement>>('moreBtn');
  private readonly moreMenu = viewChild<ElementRef<HTMLElement>>('moreMenu');
  /** The last lead the laptop drawer showed, so closing it puts focus back on its row. */
  private lastShown: string | null = null;
  /** How many status tabs fit on one line; the rest go under More. */
  private readonly fit = signal(99);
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
  protected readonly leads = pagedQuery(
    () => ['leads', 'mine', this.view().type, this.view().status, this.filters()],
    (_k, cursor) => {
      const v = this.view();
      const st = v.status;
      return api.leads.list({
        view: 'myLeads',
        kind: v.type === 'ALL' ? undefined : v.type,
        status: st === 'needs' || st === 'open' || st === 'closed' ? undefined : st,
        needsAction: st === 'needs' || undefined,
        open: st === 'open' || undefined,
        closed: st === 'closed' || undefined,
        limit: PAGE,
        cursor,
        ...this.filters(),
      });
    },
    { refreshMs: 30_000 },
  );
  protected readonly detail = query(() => (this.selected() ? ['lead', this.selected()!] : null), (k) => api.leads.get(String(k[1])));
  protected readonly perf = query(() => ['perf', 'me'], () => api.performance.me());
  protected readonly rules = query(() => ['rules'], () => api.settings.rules());
  /** Only the next callback is shown here. */
  protected readonly callbacks = query(() => ['leads', 'callbacks'], async () => (await api.leads.list({ view: 'callbacks', limit: 1 })).items);

  protected readonly rows = computed(() => this.leads.data() ?? []);
  /** The open lead: from the list, or loaded on its own when a link points to one outside the current list. */
  protected readonly current = computed<LeadSummary | null>(() => {
    const id = this.selected();
    if (!id) return null;
    const d = this.detail.data();
    return this.rows().find((l) => l.id === id) ?? (d?.id === id ? d : null);
  });
  /** "3 of 11" in the drawer, for ↑ and ↓. */
  protected readonly position = computed(() => {
    const n = this.rows().findIndex((l) => l.id === this.selected());
    return n < 0 ? null : { n: n + 1, total: this.rows().length };
  });
  protected readonly shownTabs = computed(() => this.statuses().slice(0, this.fit()));
  protected readonly moreTabs = computed(() => this.statuses().slice(this.fit()));
  /** The Filters that are set, as removable chips under the tabs. */
  protected readonly applied = computed(() => {
    const v = this.view();
    const out: Array<{ key: 'propertyType' | 'source' | 'assigned'; label: string }> = [];
    if (v.propertyType) out.push({ key: 'propertyType', label: this.i.t('types.' + v.propertyType) });
    if (v.source) out.push({ key: 'source', label: this.i.t('sources.' + v.source) });
    if (v.assigned) out.push({ key: 'assigned', label: this.i.t('leads.assigned' + v.assigned) });
    return out;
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
      ...this.txt.progress(c),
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
        this.lastShown = this.selected();
        return;
      }
      this.pushed = false;
      const back = this.lastShown;
      this.lastShown = null;
      if (back && !this.narrow()) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-lead="${back}"]`)?.focus());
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
    // Laptop status tabs: measure again when the labels, counts or width change.
    afterRenderEffect(() => {
      this.statuses();
      this.counts.data();
      this.measureTabs();
    });
    effect((onCleanup) => {
      const box = this.tabsBox()?.nativeElement;
      if (!box) return;
      const ro = new ResizeObserver(() => this.measureTabs());
      ro.observe(box.parentElement ?? box);
      onCleanup(() => ro.disconnect());
    });
    effect(() => {
      const q = this.params();
      const keep: Record<string, string> = {};
      for (const k of ['type', 'status', 'q', 'pt', 'src', 'when']) if (q.get(k)) keep[k] = q.get(k)!;
      localStorage.setItem(REMEMBER, JSON.stringify(keep));
    });
  }

  private measureTabs() {
    const box = this.tabsBox()?.nativeElement;
    const m = this.measureBox()?.nativeElement;
    if (!box || !m) return;
    const widths = Array.from(m.children, (c) => (c as HTMLElement).offsetWidth);
    const more = widths.pop() ?? 0;
    const avail = box.clientWidth;
    if (widths.reduce((a, b) => a + b, 0) <= avail) {
      this.fit.set(widths.length);
      return;
    }
    // More shows the selected tab's label when that tab is inside it, so leave room for the widest.
    let used = Math.max(more, Math.max(...widths) + 18);
    let k = 0;
    while (k < widths.length && used + widths[k] <= avail) used += widths[k++];
    this.fit.set(k);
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
  protected tabClass(st: StatusKey, on: boolean) {
    if (on) return st === 'needs' ? 'border-urgent text-urgent' : 'border-action text-ink';
    return 'border-transparent text-ink-muted hover:text-ink';
  }
  protected pillClass(st: StatusKey) {
    if (st === 'needs') return 'bg-urgent text-urgent-ink';
    if (this.view().status === st) return 'bg-action-soft text-action';
    return 'bg-sunken text-ink-muted';
  }
  /** The Next column: when to call back or meet, or why it stopped (the status beside it already says which). */
  protected next(l: LeadSummary) {
    return this.txt.next(l);
  }
  protected removeFilter(key: 'propertyType' | 'source' | 'assigned') {
    this.set({ [key]: '' });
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
    if (l.status === 'MEETING' && l.meetingAt) return this.i.t('meetings.at', { at: this.txt.meeting(l) });
    return this.txt.next(l) ?? this.i.ago(l.assignedAt);
  }

  /** Change the filters. Each change starts the list from the top. */
  protected set(patch: Partial<View>) {
    const v = { ...this.view(), ...patch };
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
  /** True when opening the laptop drawer added a history entry, so closing it can go Back. */
  private pushed = false;
  protected open(id: string) {
    if (this.narrow()) this.listScroll = window.scrollY;
    const replace = !this.narrow() && !!this.selected();
    if (!this.narrow() && !replace) this.pushed = true;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { lead: id }, queryParamsHandling: 'merge', replaceUrl: replace });
  }
  /** Laptop drawer: close it (Back, when opening it added a history entry). */
  protected closeLead() {
    if (this.pushed) window.history.back();
    else void this.router.navigate([], { relativeTo: this.route, queryParams: { lead: null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.pushed = false;
  }
  /** ↑ / ↓ (or K / J) walk the list without closing the drawer. */
  protected step(d: 1 | -1) {
    const list = this.rows();
    const at = list.findIndex((l) => l.id === this.selected());
    const to = list[at + d];
    if (at < 0 || !to) return;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { lead: to.id }, queryParamsHandling: 'merge', replaceUrl: true });
    document.querySelector(`[data-lead="${to.id}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  protected drawerKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.closeLead();
    } else if (e.key === 'ArrowDown' || e.key === 'j') {
      e.preventDefault();
      this.step(1);
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      e.preventDefault();
      this.step(-1);
    }
  }
  /** More menu: focus moves into it, arrows move between items, Esc and picking return focus to More. */
  protected toggleMore() {
    this.moreOpen.set(!this.moreOpen());
    if (this.moreOpen()) requestAnimationFrame(() => this.moreItems()[0]?.focus());
  }
  private moreItems() {
    return Array.from(this.moreMenu()?.nativeElement.querySelectorAll<HTMLElement>('button') ?? []);
  }
  protected pickMore(st: StatusKey) {
    this.moreOpen.set(false);
    this.set({ status: st });
    requestAnimationFrame(() => this.moreBtn()?.nativeElement.focus());
  }
  protected moreKey(e: KeyboardEvent) {
    if (!this.moreOpen()) return;
    const items = this.moreItems();
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      this.moreOpen.set(false);
      this.moreBtn()?.nativeElement.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = items.length;
      items[(at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n]?.focus();
    } else if (e.key === 'Tab') {
      this.moreOpen.set(false);
    }
  }
  protected recorded(text: string) {
    this.record.set(null);
    this.flash.show(text);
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
  protected tel = (phone: string) => `tel:${phone.replace(/\s/g, '')}`;
  protected wa = (phone: string) => whatsappLink({ phone });
  /** One reused WhatsApp Web tab and a sign-in hint on computers; a new tab (the app) on phones. */
  protected readonly waA = whatsappAnchor();
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, HlmCheckbox, LoadMore, OutcomeBadge, PageHeader, ResponseClock, Select],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('allLeads.title')" [subtitle]="i.t('allLeads.subtitle')" />
    <div class="flex flex-wrap items-end gap-3">
      <input class="input w-64" type="search" [placeholder]="i.t('common.search')" [attr.aria-label]="i.t('common.search')" [(ngModel)]="q" />
      <nv-select class="w-48" [ariaLabel]="i.t('common.status')" [options]="statusOptions" [(ngModel)]="status" />
      <nv-select class="w-48" [ariaLabel]="i.t('common.stage')" [options]="stageOptions" [(ngModel)]="stage" />
      <nv-select class="w-44" [ariaLabel]="i.t('intake.kind')" [options]="kindOptions" [(ngModel)]="kind" />
      <nv-select class="w-56" [ariaLabel]="i.t('campaigns.campaign')" [options]="campaignOptions()" [(ngModel)]="campaign" />
      <label class="flex h-10 cursor-pointer items-center gap-2"><hlm-checkbox [(ngModel)]="overdue" />{{ i.t('manage.overdueNow') }}</label>
    </div>
    <section class="panel overflow-hidden">
      @if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t('common.noData') }}</nv-empty>
      } @else {
        <div class="relative overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('common.client') }}</th>
                <th>{{ i.t('common.status') }}</th>
                <th>{{ i.t('common.holder') }}</th>
                <th>{{ i.t('common.clock') }}</th>
                <th class="max-xl:hidden">{{ i.t('common.added') }}</th>
                @if (canMove()) {
                  <th><span class="sr-only">{{ i.t('common.moveLead') }}</span></th>
                }
              </tr>
            </thead>
            <tbody>
              @for (l of list.data(); track l.id) {
                <tr>
                  <td class="max-w-36 min-w-32 xl:max-w-64">
                    <a [routerLink]="['/lead', l.id]" class="block truncate font-semibold text-action" [title]="l.client.name">{{ l.client.name }}</a>
                    <span class="block truncate text-[13px] text-ink-muted" [title]="txt.want(l)">{{ txt.want(l) }}</span>
                  </td>
                  <td>
                    <nv-outcome [status]="l.status" />
                    @if (txt.next(l); as nx) {
                      <span class="mt-0.5 block max-w-44 text-xs text-ink-muted">{{ nx }}</span>
                    }
                  </td>
                  <td>
                    {{ l.holder?.name ?? '—' }}
                    <span class="block text-xs whitespace-nowrap text-ink-muted">{{ i.t('stages.' + l.stage) }}{{ l.team ? ' · ' + l.team.name : '' }}</span>
                  </td>
                  <td>
                    @if (l.clockDeadline) {
                      <nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" />
                    } @else {
                      —
                    }
                  </td>
                  <td class="max-w-40 text-ink-muted max-xl:hidden">
                    <span class="block truncate" [title]="l.campaign ? l.campaign.name + ' · ' + txt.source(l) : txt.source(l)">{{ l.campaign?.name ?? txt.source(l) }}</span>
                    <span class="block text-xs whitespace-nowrap">{{ i.ago(l.createdAt) }}</span>
                  </td>
                  @if (canMove()) {
                    <td class="w-px text-end">
                      @if (access.rowAction(l); as act) {
                        @let verb = act === 'recycle' ? i.t('common.recycle') : act === 'assign' ? i.t('common.send') : i.t('common.moveLead');
                        <button type="button" class="btn btn-secondary h-9 px-3 text-[13px] whitespace-nowrap" [attr.aria-label]="verb + ': ' + l.client.name" (click)="mover.open(l, act)">
                          {{ verb }}
                        </button>
                      }
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
        <nv-load-more class="border-t border-line" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
  `,
})
export class AllLeadsPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly s = inject(Session);
  protected readonly mover = inject(MoveLeadDialog);
  protected readonly access = inject(LeadMoveAccess);
  /** Managers move leads; Operations and Finance only look. The server still decides who can receive it. */
  protected readonly canMove = computed(() => this.s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'));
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
  // Filters live in the URL (so "See all" on a dashboard can link here filtered); a change starts from the top.
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly init = this.route.snapshot.queryParamMap;
  protected readonly q = signal(this.init.get('q') ?? '');
  protected readonly status = signal<LeadStatus | ''>(pickOf(this.init.get('status'), LEAD_STATUSES));
  protected readonly stage = signal<LeadStage | ''>(pickOf(this.init.get('stage'), LEAD_STAGES));
  protected readonly kind = signal<LeadKind | ''>(pickOf(this.init.get('kind'), LEAD_KINDS));
  protected readonly overdue = signal(this.init.get('overdue') === '1');
  /** A campaign's id, or NONE for leads that came from no campaign. */
  protected readonly campaign = signal(this.init.get('campaign') ?? '');
  private readonly campaigns = query(() => ['campaigns', 'filter'], () => api.campaigns.options());
  /** The one in the URL may be older than the 50 newest: it is fetched on its own so its name still shows. */
  private readonly linked = query(
    () => {
      const id = this.campaign();
      const list = this.campaigns.data();
      return id && id !== 'NONE' && list && !list.some((c) => c.id === id) ? ['campaigns', 'one', id] : null;
    },
    (k) => api.campaigns.options({ id: String(k[2]) }),
  );
  protected readonly campaignOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i.t('campaigns.any') },
    { value: 'NONE', label: this.i.t('campaigns.none') },
    ...[...new Map([...(this.linked.data() ?? []), ...(this.campaigns.data() ?? [])].map((c) => [c.id, c])).values()].map((c) => ({ value: c.id, label: c.name })),
  ]);
  /** The search box waits for a pause in typing before it asks the server. */
  private readonly qDebounced = debounced(this.q, 300);
  protected readonly list = pagedQuery(
    () => ['leads', 'all', this.qDebounced(), this.status(), this.stage(), this.kind(), this.overdue(), this.campaign()],
    (_k, cursor) =>
      api.leads.list({
        view: this.overdue() ? 'overdue' : 'all',
        q: this.qDebounced() || undefined,
        status: this.status() || undefined,
        stage: this.stage() || undefined,
        kind: this.kind() || undefined,
        campaignId: this.campaign() || undefined,
        cursor,
      }),
  );
  constructor() {
    effect(() => {
      const queryParams = {
        q: this.qDebounced() || null,
        status: this.status() || null,
        stage: this.stage() || null,
        kind: this.kind() || null,
        campaign: this.campaign() || null,
        overdue: this.overdue() ? '1' : null,
      };
      untracked(() => void this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge', replaceUrl: true }));
    });
  }
}

function pickOf<T extends string>(v: string | null, list: readonly T[]): T | '' {
  return v && (list as readonly string[]).includes(v) ? (v as T) : '';
}


@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, LoadMore, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('callbacks.title')" [subtitle]="i.t('callbacks.subtitle')" />
    <section class="panel overflow-hidden">
      @if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!q.data()!.length) {
        <nv-empty>{{ i.t('callbacks.empty') }}</nv-empty>
      } @else {
        <div class="relative overflow-x-auto">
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
                  <td class="font-semibold"><a routerLink="/leads" [queryParams]="{ lead: l.id }" class="text-ink">{{ l.client.name }}</a></td>
                  <td class="text-ink-muted">{{ txt.want(l) }}</td>
                  <td><a [href]="'tel:' + l.client.phone.replaceAll(' ', '')" dir="ltr" class="text-action">{{ l.client.phone }}</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <nv-load-more class="border-t border-line" [shown]="q.data()!.length" [hasMore]="q.hasMore()" [loading]="q.loadingMore()" (more)="q.loadMore()" />
      }
    </section>
  `,
})
export class CallbacksPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly now = nowSignal();
  protected readonly q = pagedQuery(() => ['leads', 'callbacks'], (_k, cursor) => api.leads.list({ view: 'callbacks', cursor }));
  protected isLate(at: string | null) {
    return !!at && new Date(at).getTime() < this.now();
  }
}
