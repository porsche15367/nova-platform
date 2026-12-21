import { ChangeDetectionStrategy, Component, inject, Injectable } from '@angular/core';
import { BrnDialogDescription, BrnDialogService, BrnDialogTitle, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import type { ProjectItem, PropertyItem, PropertyStatus } from '@nova/shared';
import { firstValueFrom } from 'rxjs';
import { fmtAgo, fmtMoney, fmtNumber, I18n } from '../core/i18n';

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

/** Everything known about one unit and its project, for anyone browsing Inventory. Editors can jump to the edit form. */
@Component({
  selector: 'nv-property-details',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BrnDialogTitle, BrnDialogDescription],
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

    <footer class="flex justify-end gap-2 border-t border-line px-6 py-4">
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
  protected readonly tone = STATUS_TONE;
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
