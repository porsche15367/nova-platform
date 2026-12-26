import { ChangeDetectionStrategy, Component, computed, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BrnDialogDescription, BrnDialogService, BrnDialogTitle, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import type { ProjectItem, PropertyHolderResult, PropertyItem, PropertyStatus } from '@nova/shared';
import { firstValueFrom } from 'rxjs';
import { api } from '../core/api';
import { fmtAgo, fmtDateTime, fmtMoney, fmtNumber, I18n } from '../core/i18n';
import { Session } from '../core/session';
import { whatsappLink } from '../core/whatsapp';
import { ReservationEnd } from './reservation-bits';

export const STATUS_TONE: Record<PropertyStatus, string> = {
  AVAILABLE: 'bg-positive-soft text-positive',
  RESERVED: 'bg-clock-soft text-clock-ink',
  SOLD: 'bg-sunken text-ink-muted',
};

interface Ctx {
  unit: PropertyItem;
  project: ProjectItem | null;
  canEdit: boolean;
  close: (result?: 'edit') => void;
}

/** A short message a salesman can send a client, in the language the app is in. Says only what a client may know. */
export function unitMessage(i: I18n, u: PropertyItem, p: ProjectItem | null) {
  const t = i.t;
  const lines = [
    t('inv.waIntro'),
    `${u.projectName} · ${u.developerName}`,
    `${t('inv.waUnit', { code: u.code })} · ${t('types.' + u.propertyType)}`,
    u.areaSqm ? `${t('inv.area')}: ${fmtNumber(u.areaSqm)} ${t('inv.sqm')}` : null,
    u.rooms != null || u.bathrooms != null ? `${t('inv.roomsBaths')}: ${u.rooms ?? '—'} / ${u.bathrooms ?? '—'}` : null,
    u.floor != null ? `${t('inv.floor')}: ${u.floor === 0 ? t('inv.ground') : u.floor}` : null,
    u.finishing ? `${t('inv.finishing')}: ${t('finishing.' + u.finishing)}` : null,
    p?.location ? `${t('inv.location')}: ${p.location}` : null,
    p?.deliveryYear ? `${t('inv.deliveryYear')}: ${p.deliveryYear}` : null,
    u.price > 0 ? t('inv.waPrice', { p: fmtNumber(u.price) }) : t('inv.priceOnRequest'),
  ];
  return lines.filter(Boolean).join('\n');
}

/** Everything known about one unit and its project, for anyone browsing Inventory. Editors can jump to the edit form. */
@Component({
  selector: 'nv-property-details',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BrnDialogTitle, BrnDialogDescription, ReservationEnd],
  host: { class: 'nv-dialog flex max-h-[calc(100dvh-2rem)] w-[min(560px,calc(100vw-2rem))] flex-col rounded-[16px] border border-line bg-surface shadow-xl' },
  template: `
    @let u = c.unit;
    @let p = c.project;
    <header class="flex items-start justify-between gap-4 border-b border-line px-6 pt-5 pb-4">
      <div class="min-w-0">
        <h2 brnDialogTitle class="m-0 text-lg leading-7 font-semibold" dir="auto">
          <span dir="ltr">{{ u.code }}</span> · {{ i.t('types.' + u.propertyType) }}
        </h2>
        <p brnDialogDescription class="m-0 text-sm text-ink-muted">{{ u.projectName }} · {{ u.developerName }}</p>
      </div>
      <span class="chip shrink-0" [class]="tone[u.status]">{{ i.t('propStatus.' + u.status) }}</span>
    </header>

    <div class="flex-1 overflow-y-auto px-6 py-5">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="tabular text-2xl font-semibold">{{ u.price > 0 ? num(u.price) + ' ' + i.t('common.egp') : i.t('inv.priceOnRequest') }}</span>
        @if (perSqm(); as m) {
          <span class="tabular text-sm text-ink-muted">{{ i.t('inv.perSqm', { n: m }) }}</span>
        }
      </div>

      @if (showHolder()) {
        <section class="mt-4 rounded-[12px] border border-line bg-sunken px-4 py-3 text-sm" aria-live="polite">
          @if (held(); as r) {
            @if (r.holder; as h) {
              <div class="font-semibold">{{ i.t(u.status === 'SOLD' ? 'inv.soldThrough' : 'inv.reservedThrough', { client: h.clientName }) }}</div>
              <dl class="m-0 mt-2 grid grid-cols-2 gap-x-6 gap-y-2 max-sm:grid-cols-1">
                <div><dt class="text-ink-muted">{{ i.t('common.salesman') }}</dt><dd class="m-0 font-medium">{{ h.salesmanName }}</dd></div>
                <div><dt class="text-ink-muted">{{ i.t('inv.theDeal') }}</dt><dd class="m-0 font-medium">{{ i.t('actions.' + h.kind) }} · <span class="tabular">{{ num(h.value) }} {{ i.t('common.egp') }}</span></dd></div>
                <div><dt class="text-ink-muted">{{ i.t('common.status') }}</dt><dd class="m-0 font-medium">{{ i.t('finance.' + h.financeStatus) }}</dd></div>
                <div><dt class="text-ink-muted">{{ i.t('inv.since') }}</dt><dd class="m-0 font-medium">{{ when(h.createdAt) }}</dd></div>
                @if (h.expiresOn) {
                  <div><dt class="text-ink-muted">{{ i.t('reserve.title') }}</dt><dd class="m-0"><nv-reservation-end [dealId]="h.dealId" [unit]="u.code" [expiresOn]="h.expiresOn" /></dd></div>
                }
              </dl>
              @if (h.canOpenLead && s.leadLink(h.leadId)) {
                <button type="button" class="btn btn-secondary mt-3" (click)="openLead(h.leadId)">{{ i.t('inv.openLead') }}</button>
              }
            } @else if (r.elsewhere) {
              <div>{{ i.t('inv.heldElsewhere') }}</div>
            } @else if (canSeeHolders()) {
              <div>{{ i.t('inv.byHand', { status: i.t('propStatus.' + u.status) }) }}</div>
            }
          } @else {
            <div class="text-ink-muted">{{ i.t('common.loading') }}</div>
          }
        </section>
      }

      <h3 class="mt-5 mb-2 text-[13px] font-semibold tracking-wide text-ink-muted uppercase">{{ i.t('inv.theUnit') }}</h3>
      <dl class="m-0 grid grid-cols-2 gap-x-6 gap-y-3 text-sm max-sm:grid-cols-1">
        <div><dt class="text-ink-muted">{{ i.t('inv.unitCode') }}</dt><dd class="m-0 font-medium"><span dir="ltr">{{ u.code }}</span></dd></div>
        <div><dt class="text-ink-muted">{{ i.t('inv.type') }}</dt><dd class="m-0 font-medium">{{ i.t('types.' + u.propertyType) }}</dd></div>
        <div><dt class="text-ink-muted">{{ i.t('inv.building') }}</dt><dd class="m-0 font-medium">{{ u.building || '—' }}</dd></div>
        <div><dt class="text-ink-muted">{{ i.t('inv.floor') }}</dt><dd class="tabular m-0 font-medium">{{ u.floor === 0 ? i.t('inv.ground') : (u.floor ?? '—') }}</dd></div>
        <div><dt class="text-ink-muted">{{ i.t('inv.area') }}</dt><dd class="tabular m-0 font-medium">{{ u.areaSqm ? num(u.areaSqm) + ' ' + i.t('inv.sqm') : '—' }}</dd></div>
        <div><dt class="text-ink-muted">{{ i.t('inv.roomsBaths') }}</dt><dd class="tabular m-0 font-medium">{{ u.rooms ?? '—' }} / {{ u.bathrooms ?? '—' }}</dd></div>
        <div><dt class="text-ink-muted">{{ i.t('inv.finishing') }}</dt><dd class="m-0 font-medium">{{ u.finishing ? i.t('finishing.' + u.finishing) : '—' }}</dd></div>
        <div><dt class="text-ink-muted">{{ i.t('inv.updated') }}</dt><dd class="m-0 font-medium">{{ ago(u.updatedAt) }}</dd></div>
      </dl>
      @if (u.notes) {
        <div class="mt-3 text-sm"><div class="text-ink-muted">{{ i.t('inv.notes') }}</div><p class="m-0 text-start whitespace-pre-line [unicode-bidi:plaintext]">{{ u.notes }}</p></div>
      }

      <h3 class="mt-6 mb-2 text-[13px] font-semibold tracking-wide text-ink-muted uppercase">{{ i.t('inv.theProject') }}</h3>
      <dl class="m-0 grid grid-cols-2 gap-x-6 gap-y-3 text-sm max-sm:grid-cols-1">
        <div><dt class="text-ink-muted">{{ i.t('inv.project') }}</dt><dd class="m-0 font-medium">{{ u.projectName }}</dd></div>
        <div><dt class="text-ink-muted">{{ i.t('inv.developer') }}</dt><dd class="m-0 font-medium">{{ u.developerName }}</dd></div>
        <div><dt class="text-ink-muted">{{ i.t('inv.location') }}</dt><dd class="m-0 font-medium">{{ p?.location || '—' }}</dd></div>
        <div><dt class="text-ink-muted">{{ i.t('inv.deliveryYear') }}</dt><dd class="tabular m-0 font-medium">{{ p?.deliveryYear ?? '—' }}</dd></div>
        @if (p) {
          <div class="col-span-full"><dt class="text-ink-muted">{{ i.t('inv.inProject') }}</dt><dd class="m-0 font-medium">{{ i.t('inv.availableOf', { a: p.available, n: p.properties }) }}{{ p.priceFrom ? ' · ' + i.t('inv.from', { p: money(p.priceFrom) }) : '' }}</dd></div>
        }
      </dl>
      @if (p?.notes) {
        <div class="mt-3 text-sm"><div class="text-ink-muted">{{ i.t('inv.notes') }}</div><p class="m-0 text-start whitespace-pre-line [unicode-bidi:plaintext]">{{ p!.notes }}</p></div>
      }
    </div>

    <footer class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">
      @if (u.status === 'AVAILABLE') {
        <a class="btn btn-secondary me-auto" [href]="whatsapp()" target="_blank" rel="noopener noreferrer">{{ i.t('inv.shareWa') }}</a>
      }
      @if (c.canEdit) {
        <button type="button" class="btn btn-secondary" (click)="c.close('edit')">{{ i.t('common.edit') }}</button>
      }
      <button type="button" class="btn btn-primary" data-autofocus (click)="c.close()">{{ i.t('common.close') }}</button>
    </footer>
  `,
})
export class PropertyDetailsDialog {
  protected readonly i = inject(I18n);
  protected readonly c = injectBrnDialogContext<Ctx>();
  protected readonly s = inject(Session);
  private readonly router = inject(Router);
  protected readonly tone = STATUS_TONE;
  /** Who holds a reserved or sold unit. The server shows each person only the deals they could already see. */
  protected readonly held = signal<PropertyHolderResult | null>(null);
  /** People who'd be told a unit was marked by hand. A salesman sees nothing here, not even that someone else holds it. */
  protected readonly canSeeHolders = computed(() => this.s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'ADMIN', 'FINANCE'));

  /** Nothing at all for a salesman unless the deal is their own, so an empty box doesn't hint at anything. */
  protected readonly showHolder = computed(() => {
    if (this.c.unit.status === 'AVAILABLE') return false;
    const r = this.held();
    return this.canSeeHolders() || !!r?.holder;
  });

  constructor() {
    if (this.c.unit.status !== 'AVAILABLE') {
      api.inventory.holder(this.c.unit.id).then(
        (r) => this.held.set(r),
        () => this.held.set({ holder: null, elsewhere: false, otherLiveDeals: 0 }),
      );
    }
  }

  protected when(iso: string) {
    return fmtDateTime(iso, this.i.locale);
  }

  protected openLead(leadId: string) {
    const link = this.s.leadLink(leadId);
    this.c.close();
    if (link) void this.router.navigateByUrl(link);
  }

  protected readonly whatsapp = () => whatsappLink({ text: unitMessage(this.i, this.c.unit, this.c.project) });
  protected readonly money = fmtMoney;
  protected readonly num = fmtNumber;
  protected ago(iso: string) {
    return fmtAgo(iso, this.i.locale);
  }
  protected perSqm() {
    const u = this.c.unit;
    return u.areaSqm && u.price > 0 ? fmtNumber(Math.round(u.price / u.areaSqm)) : null;
  }
}

/** Opens the details popup. Resolves to 'edit' when an editor asks to change the unit. */
@Injectable({ providedIn: 'root' })
export class PropertyDetails {
  private readonly dialogs = inject(BrnDialogService);

  async show(unit: PropertyItem, project: ProjectItem | null, canEdit: boolean): Promise<'edit' | undefined> {
    const ref = this.dialogs.open(PropertyDetailsDialog, undefined, { unit, project, canEdit }, {
      backdropClass: 'nv-dialog-backdrop',
      autoFocus: '[data-autofocus]',
    });
    return (await firstValueFrom(ref.closed$)) === 'edit' ? 'edit' : undefined;
  }
}
