import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import {
  FINISHINGS,
  INVENTORY_EDITORS,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  type DeveloperItem,
  type ProjectItem,
  type PropertyHolderResult,
  type PropertyItem,
  type PropertyStatus,
  type PropertyType,
} from '@nova/shared';
import { api, debounced, errorMessage, pagedQuery, query } from '../core/api';
import { LoadMore } from '../ui/paging';
import { fmtMoney, fmtNumber, I18n } from '../core/i18n';
import { Session } from '../core/session';
import { Confirm } from '../ui/confirm';
import { ProjectPlans } from '../ui/project-plans';
import { PropertyDetails, STATUS_TONE } from '../ui/property-details';
import { Select, type SelectOption } from '../ui/select';
import { UnitImport } from '../ui/unit-import';
import { Empty, Notice, PageHeader, PanelTitle, Stat, type Msg } from '../ui/ui';

type Panel =
  | { kind: 'developer'; item: DeveloperItem | null }
  | { kind: 'project'; item: ProjectItem | null }
  | { kind: 'property'; item: PropertyItem | null }
  | { kind: 'import'; item: null }
  | null;


/**
 * The company's stock, as developer > project > property. Everyone can browse and filter it;
 * Operations and management add and update it from the panel on the side.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, NgTemplateOutlet, Empty, LoadMore, Notice, PageHeader, PanelTitle, ProjectPlans, Select, Stat, UnitImport],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('inv.title')" [subtitle]="i.t('inv.subtitle')">
      @if (canEdit()) {
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn btn-secondary" (click)="open({ kind: 'import', item: null })">{{ i.t('unitImport.button') }}</button>
          <button type="button" class="btn btn-secondary" (click)="open({ kind: 'developer', item: null })">{{ i.t('inv.addDeveloper') }}</button>
          <button type="button" class="btn btn-secondary" [disabled]="!summary.data()?.developers" (click)="open({ kind: 'project', item: null })">{{ i.t('inv.addProject') }}</button>
          <button type="button" class="btn btn-primary" [disabled]="!summary.data()?.projects" (click)="open({ kind: 'property', item: null })">{{ i.t('inv.addProperty') }}</button>
        </div>
      }
    </nv-page-header>

    <section class="grid grid-cols-4 gap-4 max-lg:grid-cols-2">
      <nv-stat [label]="i.t('inv.developers')" [value]="summary.data()?.developers ?? '—'" />
      <nv-stat [label]="i.t('inv.projects')" [value]="summary.data()?.projects ?? '—'" />
      <nv-stat [label]="i.t('inv.available')" [value]="totals().available" [hint]="i.t('inv.ofTotal', { n: totals().all })" />
      <nv-stat [label]="i.t('inv.reservedSold')" [value]="totals().reserved + ' / ' + totals().sold" />
    </section>

    <div class="grid grid-cols-[280px_minmax(0,1fr)] items-start gap-6 max-xl:grid-cols-1">
      <!-- Developers and their projects -->
      <section class="panel overflow-hidden">
        <nv-panel-title>{{ i.t('inv.developers') }}</nv-panel-title>
        <ul class="m-0 flex list-none flex-col p-2">
          <li>
            <button type="button" class="tree-row" [class.tree-on]="!devId() && !projId()" (click)="pick(null, null)">
              <span class="flex-1 font-semibold">{{ i.t('inv.all') }}</span>
              <span class="text-xs text-ink-muted">{{ totals().available }}</span>
            </button>
          </li>
          @for (d of devs.data() ?? []; track d.id) {
            <li>
              <button type="button" class="tree-row" [class.tree-on]="devId() === d.id && !projId()" (click)="pick(d.id, null)">
                <span class="flex-1 truncate font-semibold">{{ d.name }}</span>
                <span class="text-xs whitespace-nowrap text-ink-muted">{{ i.t('inv.availableOf', { a: d.available, n: d.properties }) }}</span>
              </button>
              @if (devId() === d.id) {
                <ul class="m-0 flex list-none flex-col border-s border-line ps-2 ms-4" animate.enter="nv-enter">
                  @for (p of devProjects.data() ?? []; track p.id) {
                    <li>
                      <button type="button" class="tree-row text-[13px]" [class.tree-on]="projId() === p.id" (click)="pick(d.id, p.id)">
                        <span class="flex-1 truncate">{{ p.name }}</span>
                        <span class="text-xs whitespace-nowrap text-ink-muted">{{ i.t('inv.availableOf', { a: p.available, n: p.properties }) }}</span>
                      </button>
                    </li>
                  } @empty {
                    @if (devProjects.data()) {
                      <li class="px-3 py-2 text-[13px] text-ink-muted">{{ i.t('inv.noProjects') }}</li>
                    }
                  }
                  @if (devProjects.hasMore()) {
                    <li><nv-load-more class="p-1!" [shown]="devProjects.data()!.length" [hasMore]="true" [loading]="devProjects.loadingMore()" (more)="devProjects.loadMore()" /></li>
                  }
                  @if (canEdit()) {
                    <li class="flex gap-3 px-3 py-2 text-[13px]">
                      <button type="button" class="link" (click)="open({ kind: 'project', item: null })">+ {{ i.t('inv.addProject') }}</button>
                      <button type="button" class="link text-ink-muted!" (click)="open({ kind: 'developer', item: d })">{{ i.t('common.edit') }}</button>
                    </li>
                  }
                </ul>
              }
            </li>
          } @empty {
            @if (devs.data()) {
              <li class="px-3 py-6 text-center text-[13px] text-ink-muted">{{ i.t('inv.noDevelopers') }}</li>
            }
          }
        </ul>
        @if (devs.data()?.length) {
          <nv-load-more class="border-t border-line" [shown]="devs.data()!.length" [total]="summary.data()?.developers ?? null" [hasMore]="devs.hasMore()" [loading]="devs.loadingMore()" (more)="devs.loadMore()" />
        }
      </section>

      <!-- Properties -->
      <section class="panel min-w-0 overflow-hidden">
        <nv-panel-title>
          {{ heading() }}
          @if (project(); as p) {
            <span aside class="flex items-center gap-3 text-[13px] font-normal text-ink-muted">
              {{ p.location ?? '' }}{{ p.deliveryYear ? ' · ' + i.t('inv.delivery', { y: p.deliveryYear }) : '' }}
              @if (canEdit()) {
                <button type="button" class="btn btn-ghost btn-sm" (click)="open({ kind: 'project', item: p })">{{ i.t('common.edit') }}</button>
              }
            </span>
          }
        </nv-panel-title>
        @if (project(); as p) {
          @for (pid of [p.id]; track pid) {
            <nv-project-plans [projectId]="pid" [canEdit]="canEdit()" />
          }
        }
        <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <input class="input w-56 max-sm:w-full" type="search" [placeholder]="i.t('inv.search')" [attr.aria-label]="i.t('inv.search')" [(ngModel)]="q" />
          <nv-select class="w-44" [ariaLabel]="i.t('common.status')" [options]="statusFilter" [(ngModel)]="status" />
          <nv-select class="w-44" [ariaLabel]="i.t('inv.type')" [options]="typeFilter" [(ngModel)]="type" />
        </div>
        @if (!list.data()) {
          <nv-empty>{{ i.t('common.loading') }}</nv-empty>
        } @else if (!list.data()!.length) {
          <nv-empty>{{ i.t('inv.noProperties') }}</nv-empty>
        } @else {
          <div class="overflow-x-auto">
            <table class="table-std">
              <thead>
                <tr>
                  <th>{{ i.t('inv.unit') }}</th>
                  @if (!projId()) {
                    <th>{{ i.t('inv.project') }}</th>
                  }
                  <th>{{ i.t('inv.type') }}</th>
                  <th class="text-end">{{ i.t('inv.area') }}</th>
                  <th>{{ i.t('inv.roomsBaths') }}</th>
                  <th>{{ i.t('inv.finishing') }}</th>
                  <th class="text-end">{{ i.t('inv.price') }}</th>
                  <th>{{ i.t('common.status') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (u of list.data(); track u.id) {
                  <tr class="cursor-pointer" [class.bg-action-soft]="editingId() === u.id" (click)="details(u)">
                    <td>
                      <button type="button" class="cursor-pointer border-0 bg-transparent p-0 font-semibold whitespace-nowrap text-ink" dir="ltr" [attr.aria-label]="i.t('inv.detailsOf', { code: u.code })" (click)="$event.stopPropagation(); details(u)">{{ u.code }}</button>
                      @if (u.floor !== null) {
                        <span class="block text-xs text-ink-muted">{{ i.t('inv.floorN', { n: u.floor }) }}</span>
                      }
                    </td>
                    @if (!projId()) {
                      <td>{{ u.projectName }}<span class="block text-xs text-ink-muted">{{ u.developerName }}</span></td>
                    }
                    <td>{{ i.t('types.' + u.propertyType) }}</td>
                    <td class="tabular text-end whitespace-nowrap">{{ u.areaSqm ? num(u.areaSqm) + ' ' + i.t('inv.sqm') : '—' }}</td>
                    <td class="tabular">{{ u.rooms ?? '—' }} / {{ u.bathrooms ?? '—' }}</td>
                    <td class="text-ink-muted">{{ u.finishing ? i.t('finishing.' + u.finishing) : '—' }}</td>
                    <td class="tabular text-end font-semibold">{{ u.price > 0 ? money(u.price) : i.t('inv.onRequest') }}</td>
                    <td class="whitespace-nowrap"><span class="chip" [class]="tone[u.status]">{{ i.t('propStatus.' + u.status) }}</span></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <nv-load-more class="border-t border-line" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
        }
      </section>

      <!-- Add and edit -->
      @if (panel(); as p) {
        <!-- A drawer over the page, so the table keeps its width while editing. -->
        <section
          class="fixed inset-y-0 end-0 z-40 flex w-[420px] max-w-full flex-col overflow-y-auto border-s border-line bg-surface shadow-2xl"
          role="dialog"
          [attr.aria-label]="panelTitle()"
          animate.enter="nv-slide-in"
          animate.leave="nv-leave"
          (keydown.escape)="close()"
        >
          <nv-panel-title>
            {{ panelTitle() }}
            <button aside type="button" class="btn btn-ghost btn-sm" (click)="close()">{{ i.t('common.close') }}</button>
          </nv-panel-title>
          @switch (p.kind) {
            @case ('import') {
              <nv-unit-import [here]="importInto()" (imported)="reloadAll()" />
            }
            @case ('developer') {
              <form #f="ngForm" class="flex flex-col gap-3 px-5 py-4" (ngSubmit)="saveDeveloper(f)">
                <label class="field">{{ i.t('inv.developerName') }}<input class="input" name="name" required minlength="2" maxlength="120" [ngModel]="p.item?.name ?? ''" /></label>
                <label class="field">{{ i.t('inv.notes') }}<textarea class="input" name="notes" maxlength="1000" [ngModel]="p.item?.notes ?? ''"></textarea></label>
                <ng-container *ngTemplateOutlet="actions; context: { f, del: p.item ? delDeveloper : null }" />
              </form>
            }
            @case ('project') {
              <form #f="ngForm" class="flex flex-col gap-3 px-5 py-4" (ngSubmit)="saveProject(f)">
                <label class="field">{{ i.t('inv.developer') }}<nv-select name="developerId" required [placeholder]="i.t('admin.choose')" [options]="developerOptions()" [ngModel]="p.item?.developerId ?? devId() ?? ''" /></label>
                <label class="field">{{ i.t('inv.projectName') }}<input class="input" name="name" required minlength="2" maxlength="120" [ngModel]="p.item?.name ?? ''" /></label>
                <div class="grid grid-cols-2 gap-3">
                  <label class="field">{{ i.t('inv.location') }}<input class="input" name="location" maxlength="200" [ngModel]="p.item?.location ?? ''" /></label>
                  <label class="field">{{ i.t('inv.deliveryYear') }}<input class="input" name="deliveryYear" type="number" min="1990" max="2100" [ngModel]="p.item?.deliveryYear ?? null" /></label>
                </div>
                <label class="field">{{ i.t('inv.notes') }}<textarea class="input" name="notes" maxlength="1000" [ngModel]="p.item?.notes ?? ''"></textarea></label>
                <ng-container *ngTemplateOutlet="actions; context: { f, del: p.item ? delProject : null }" />
              </form>
            }
            @case ('property') {
              <form #f="ngForm" class="flex flex-col gap-3 px-5 py-4" (ngSubmit)="saveProperty(f)">
                <label class="field">{{ i.t('inv.project') }}<nv-select name="projectId" required [placeholder]="i.t('admin.choose')" [options]="projectOptions()" [ngModel]="p.item?.projectId ?? projId() ?? ''" /></label>
                <div class="grid grid-cols-2 gap-3">
                  <label class="field">{{ i.t('inv.unitCode') }}<input class="input" name="code" dir="ltr" required maxlength="40" [ngModel]="p.item?.code ?? ''" /></label>
                  <label class="field">{{ i.t('inv.type') }}<nv-select name="propertyType" required [options]="typeOptions" [ngModel]="p.item?.propertyType ?? 'APARTMENT'" /></label>
                  <label class="field">{{ i.t('inv.building') }}<input class="input" name="building" maxlength="40" [ngModel]="p.item?.building ?? ''" /></label>
                  <label class="field">{{ i.t('inv.floor') }}<input class="input" name="floor" type="number" min="-5" max="200" [ngModel]="p.item?.floor ?? null" /></label>
                  <label class="field">{{ i.t('inv.areaSqm') }}<input class="input" name="areaSqm" type="number" min="1" [ngModel]="p.item?.areaSqm ?? null" /></label>
                  <label class="field">{{ i.t('inv.finishing') }}<nv-select name="finishing" [placeholder]="'—'" [options]="finishingOptions" [ngModel]="p.item?.finishing ?? ''" /></label>
                  <label class="field">{{ i.t('intake.rooms') }}<input class="input" name="rooms" type="number" min="0" max="50" [ngModel]="p.item?.rooms ?? null" /></label>
                  <label class="field">{{ i.t('intake.baths') }}<input class="input" name="bathrooms" type="number" min="0" max="50" [ngModel]="p.item?.bathrooms ?? null" /></label>
                  <label class="field">{{ i.t('inv.priceEgp') }}<input class="input" name="price" type="number" min="1" required [ngModel]="p.item?.price ?? null" /></label>
                  <label class="field">{{ i.t('common.status') }}<nv-select name="status" [options]="statusOptions" [ngModel]="p.item?.status ?? 'AVAILABLE'" /></label>
                </div>
                <label class="field">{{ i.t('inv.notes') }}<textarea class="input" name="notes" maxlength="1000" [ngModel]="p.item?.notes ?? ''"></textarea></label>
                <ng-container *ngTemplateOutlet="actions; context: { f, del: p.item ? delProperty : null }" />
              </form>
            }
          }
        </section>
      }
    </div>

    <ng-template #actions let-f="f" let-del="del">
      @if (msg(); as m) {
        <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
      }
      <div class="flex items-center gap-3">
        <button type="submit" class="btn btn-primary" [disabled]="f.invalid || busy()">{{ i.t('common.save') }}</button>
        @if (del) {
          <button type="button" class="btn btn-move ms-auto" [disabled]="busy()" (click)="del()">{{ i.t('common.delete') }}</button>
        }
      </div>
    </ng-template>
  `,
})
export class InventoryPage {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  protected readonly canEdit = computed(() => this.s.has(...INVENTORY_EDITORS));
  protected readonly money = fmtMoney;
  protected readonly num = fmtNumber;
  protected readonly tone = STATUS_TONE;

  protected readonly devId = signal<string | null>(null);
  protected readonly projId = signal<string | null>(null);
  protected readonly q = signal('');
  protected readonly status = signal<PropertyStatus | ''>('');
  protected readonly type = signal<PropertyType | ''>('');
  protected readonly panel = signal<Panel>(null);
  protected readonly msg = signal<Msg>(null);
  protected readonly busy = signal(false);
  private readonly confirm = inject(Confirm);

  // Every list here is paged on the server; the header totals are counted there too.
  protected readonly summary = query(() => ['inv-summary'], () => api.inventory.summary());
  protected readonly devs = pagedQuery(() => ['inv-devs'], (_k, cursor) => api.inventory.developers({ cursor }));
  /** The open developer's projects, under it in the tree. */
  protected readonly devProjects = pagedQuery(
    () => (this.devId() ? ['inv-projects', this.devId()] : null),
    (k, cursor) => api.inventory.projects({ developerId: String(k[1]), cursor }),
  );
  /** Projects for the property form's picker: the form's developer, or the first 100 when none is picked. */
  private readonly formDevId = computed(() => {
    const p = this.panel();
    return p?.kind === 'property' ? (p.item?.developerId ?? this.devId() ?? '') : null;
  });
  private readonly formProjects = query(
    () => (this.formDevId() === null ? null : ['inv-projects', 'form', this.formDevId()]),
    async (k) => (await api.inventory.projects({ developerId: String(k[2]) || undefined, limit: 100 })).items,
  );
  private readonly qd = debounced(this.q);
  protected readonly list = pagedQuery(
    () => ['inv-props', this.devId(), this.projId(), this.status(), this.type(), this.qd()],
    (_k, cursor) =>
      api.inventory.properties({
        developerId: this.projId() ? undefined : (this.devId() ?? undefined),
        projectId: this.projId() ?? undefined,
        status: this.status() || undefined,
        propertyType: this.type() || undefined,
        q: this.qd() || undefined,
        cursor,
      }),
  );

  protected readonly totals = computed(() => {
    const t = this.summary.data();
    return { all: t?.properties ?? 0, available: t?.available ?? 0, reserved: t?.reserved ?? 0, sold: t?.sold ?? 0 };
  });

  protected readonly project = computed(() => (this.devProjects.data() ?? []).find((p) => p.id === this.projId()) ?? null);
  protected readonly importInto = computed(() => {
    const p = this.project();
    return p && { project: p.name, developer: p.developerName };
  });
  protected readonly heading = computed(() => {
    if (this.project()) return `${this.project()!.name} · ${this.project()!.developerName}`;
    const d = (this.devs.data() ?? []).find((x) => x.id === this.devId());
    return d ? d.name : this.i.t('inv.allProperties');
  });
  protected readonly editingId = computed(() => {
    const p = this.panel();
    return p?.kind === 'property' ? (p.item?.id ?? null) : null;
  });
  protected readonly panelTitle = computed(() => {
    const p = this.panel();
    if (!p) return '';
    if (p.kind === 'import') return this.i.t('unitImport.title');
    const key = { developer: 'Developer', project: 'Project', property: 'Property' }[p.kind];
    return this.i.t(p.item ? `inv.edit${key}` : `inv.add${key}`);
  });

  protected readonly developerOptions = computed<SelectOption[]>(() => (this.devs.data() ?? []).map((d) => ({ value: d.id, label: d.name })));
  protected readonly projectOptions = computed<SelectOption[]>(() =>
    (this.formProjects.data() ?? []).map((p) => ({ value: p.id, label: p.name, group: p.developerName })),
  );
  protected readonly typeOptions: SelectOption[] = PROPERTY_TYPES.map((t) => ({ value: t, label: this.i.t('types.' + t) }));
  protected readonly statusOptions: SelectOption[] = PROPERTY_STATUSES.map((s) => ({ value: s, label: this.i.t('propStatus.' + s) }));
  protected readonly finishingOptions: SelectOption[] = [
    { value: '', label: '—' },
    ...FINISHINGS.map((f) => ({ value: f, label: this.i.t('finishing.' + f) })),
  ];
  protected readonly statusFilter: SelectOption[] = [
    { value: '', label: `${this.i.t('common.status')}: ${this.i.t('common.all')}` },
    ...this.statusOptions,
  ];
  protected readonly typeFilter: SelectOption[] = [{ value: '', label: `${this.i.t('inv.type')}: ${this.i.t('common.all')}` }, ...this.typeOptions];

  protected pick(devId: string | null, projId: string | null) {
    this.devId.set(devId);
    this.projId.set(projId);
  }

  /** Anyone can open a unit's full details; editors can go on to edit it from there. */
  protected async details(u: PropertyItem) {
    const project =
      (this.devProjects.data() ?? []).find((p) => p.id === u.projectId) ?? (await api.inventory.projects({ id: u.projectId })).items[0] ?? null;
    if ((await this.detailsPopup.show(u, project, this.canEdit())) === 'edit') this.open({ kind: 'property', item: u });
  }
  private readonly detailsPopup = inject(PropertyDetails);

  protected open(p: Panel) {
    this.msg.set(null);
    this.panel.set(p);
  }

  protected close() {
    this.panel.set(null);
    this.msg.set(null);
  }

  protected async reloadAll() {
    await Promise.all([this.summary.reload(), this.devs.reload(), this.devProjects.reload(), this.formProjects.reload(), this.list.reload()]);
  }

  private async run(fn: () => Promise<unknown>, ok: string, closeAfter = true) {
    this.busy.set(true);
    this.msg.set(null);
    try {
      await fn();
      await this.reloadAll();
      if (closeAfter) this.panel.set(null);
      this.msg.set({ tone: 'success', text: ok });
    } catch (e) {
      this.msg.set({ tone: 'error', text: errorMessage(e) });
    } finally {
      this.busy.set(false);
    }
  }

  private static num(v: unknown): number | null {
    return v === null || v === undefined || v === '' ? null : Number(v);
  }

  protected saveDeveloper(f: NgForm) {
    const p = this.panel();
    if (p?.kind !== 'developer' || f.invalid) return;
    const v = f.value as { name: string; notes: string };
    const body = { name: v.name, notes: v.notes || null };
    void this.run(
      () => (p.item ? api.inventory.updateDeveloper(p.item.id, body) : api.inventory.createDeveloper(body)),
      this.i.t('inv.saved'),
    );
  }

  protected saveProject(f: NgForm) {
    const p = this.panel();
    if (p?.kind !== 'project' || f.invalid) return;
    const v = f.value as { developerId: string; name: string; location: string; deliveryYear: unknown; notes: string };
    const body = {
      developerId: v.developerId,
      name: v.name,
      location: v.location || null,
      deliveryYear: InventoryPage.num(v.deliveryYear),
      notes: v.notes || null,
    };
    void this.run(async () => {
      if (p.item) await api.inventory.updateProject(p.item.id, body);
      else {
        const made = await api.inventory.createProject(body);
        this.pick(body.developerId, made.id);
      }
    }, this.i.t('inv.saved'));
  }

  protected async saveProperty(f: NgForm) {
    const p = this.panel();
    if (p?.kind !== 'property' || f.invalid) return;
    const v = f.value as Record<string, unknown>;
    const body = {
      projectId: v['projectId'] as string,
      code: v['code'] as string,
      propertyType: v['propertyType'] as PropertyType,
      building: (v['building'] as string) || null,
      floor: InventoryPage.num(v['floor']),
      areaSqm: InventoryPage.num(v['areaSqm']),
      rooms: InventoryPage.num(v['rooms']),
      bathrooms: InventoryPage.num(v['bathrooms']),
      finishing: ((v['finishing'] as string) || null) as PropertyItem['finishing'],
      price: Number(v['price']),
      status: ((v['status'] as string) || 'AVAILABLE') as PropertyStatus,
      notes: (v['notes'] as string) || null,
    };
    let release: { releaseLiveDeal: true; releaseReason: string } | null = null;
    if (p.item && p.item.status !== 'AVAILABLE' && body.status !== p.item.status) {
      const go = await this.leaveDeal(p.item, body.status);
      if (go === 'stop') return;
      if (go !== 'ok') release = { releaseLiveDeal: true, releaseReason: go.reason };
    }
    // Adding keeps the panel open with the same project, so several units go in quickly.
    void this.run(
      async () => {
        if (p.item) await api.inventory.updateProperty(p.item.id, release ? { ...body, ...release } : body);
        else {
          await api.inventory.createProperty(body);
          f.resetForm({ ...v, code: '', floor: null, notes: '' });
        }
      },
      p.item ? this.i.t('inv.saved') : this.i.t('inv.propertyAdded', { code: body.code }),
      !!p.item,
    );
  }

  /**
   * Moving a unit off Reserved or Sold by hand doesn't touch the deal that holds it, so the unit could be sold twice.
   * The server refuses unless the editor confirms the release here; the release goes into the lead's history.
   */
  private async leaveDeal(u: PropertyItem, to: PropertyStatus): Promise<'ok' | 'stop' | { reason: string }> {
    let r: PropertyHolderResult;
    try {
      r = await api.inventory.holder(u.id);
    } catch (e) {
      // Can't tell whether a deal holds it, so don't free it blind.
      this.msg.set({ tone: 'error', text: errorMessage(e) });
      return 'stop';
    }
    // Editors see the whole company, so a live deal always comes back with its holder.
    const h = r.holder;
    if (!h) return 'ok';
    const reason = await this.confirm.askReason({
      title: this.i.t('inv.liveDealTitle'),
      body: this.i.t('inv.liveDealBody', {
        who: h.salesmanName,
        kind: this.i.t('actions.' + h.kind),
        code: u.code,
        client: h.clientName,
        status: this.i.t('propStatus.' + to),
        more: r.otherLiveDeals ? this.i.t('inv.moreDeals', { n: r.otherLiveDeals }) : '',
      }),
      confirm: this.i.t('inv.liveDealOk'),
      reasonLabel: this.i.t('inv.releaseReason'),
      danger: true,
    });
    return reason ? { reason } : 'stop';
  }

  protected readonly delDeveloper = async () => {
    const p = this.panel();
    if (p?.kind !== 'developer' || !p.item) return;
    const id = p.item.id;
    if (!(await this.askDelete(p.item.name))) return;
    void this.run(async () => {
      await api.inventory.deleteDeveloper(id);
      if (this.devId() === id) this.pick(null, null);
    }, this.i.t('inv.deleted'));
  };

  protected readonly delProject = async () => {
    const p = this.panel();
    if (p?.kind !== 'project' || !p.item) return;
    const id = p.item.id;
    if (!(await this.askDelete(p.item.name))) return;
    void this.run(async () => {
      await api.inventory.deleteProject(id);
      if (this.projId() === id) this.projId.set(null);
    }, this.i.t('inv.deleted'));
  };

  private askDelete(name: string) {
    return this.confirm.ask({ title: this.i.t('confirm.deleteTitle', { name }), body: this.i.t('confirm.deleteBody'), confirm: this.i.t('common.delete'), danger: true });
  }

  protected readonly delProperty = async () => {
    const p = this.panel();
    if (p?.kind !== 'property' || !p.item) return;
    const id = p.item.id;
    if (!(await this.askDelete(p.item.code))) return;
    void this.run(() => api.inventory.deleteProperty(id), this.i.t('inv.deleted'));
  };
}
