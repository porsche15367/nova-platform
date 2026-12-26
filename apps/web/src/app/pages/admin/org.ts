import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { OrgUnitKind } from '@nova/shared';
import { api, errorMessage, query, QueryRegistry } from '../../core/api';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n';
import { Confirm } from '../../ui/confirm';
import { buildChart, CHILD_KINDS, unitPath, type ChartNode } from '../../core/org';
import { Session } from '../../core/session';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PageHeader, type Msg } from '../../ui/ui';
import { Side } from './people';
import { PlaceEmployee } from './place-employee';
import { AdminTabs } from './tabs';

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

/** One box in the chart, then its children underneath. Renders itself for each child. */
@Component({
  selector: 'nv-org-node',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @let n = node();
    <button
      type="button"
      class="org-card panel relative z-[1] block cursor-pointer p-3 text-start transition-shadow hover:shadow-md"
      [class]="selected() === n.unit.id ? 'border-action! ring-2 ring-action' : !n.unit.parentId ? 'border-action!' : ''"
      [attr.aria-pressed]="selected() === n.unit.id"
      (click)="pick($event, n.unit.id)"
    >
      <span class="flex items-start justify-between gap-2">
        <span class="min-w-0 font-semibold leading-snug break-words" [class.text-base]="!n.unit.parentId">{{ n.unit.name }}</span>
        <span class="chip shrink-0">{{ i.t('kinds.' + n.unit.kind) }}</span>
      </span>
      @if (n.head; as h) {
        <span class="mt-2.5 flex items-center gap-2">
          <span aria-hidden="true" class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-action-soft text-xs font-semibold text-action">{{ ini(h.name) }}</span>
          <span class="min-w-0">
            <span class="block truncate text-sm font-medium">{{ h.name }}</span>
            <span class="block truncate text-xs text-ink-muted">{{ i.t('roles.' + h.role) }}</span>
          </span>
        </span>
      } @else {
        <span class="mt-2.5 block text-sm text-ink-muted italic">{{ i.t('admin.noHead') }}</span>
      }
      <span class="mt-2 flex flex-wrap gap-x-3 text-xs text-ink-muted">
        @if (n.people.length) {
          <span>{{ i.t('admin.here', { n: i.num(n.people.length) }) }}</span>
        }
        @if (n.children.length) {
          <span>{{ i.t('admin.inAll', { n: i.num(n.total) }) }}</span>
        }
        @if (!n.people.length && !n.children.length) {
          <span>{{ i.t('admin.empty') }}</span>
        }
      </span>
    </button>
    @if (n.children.length) {
      <ul [class.org-stack]="n.stack">
        @for (c of n.children; track c.unit.id) {
          <li><nv-org-node [node]="c" [selected]="selected()" (picked)="picked.emit($event)" /></li>
        }
      </ul>
    }
  `,
})
export class OrgNode {
  protected readonly i = inject(I18n);
  readonly node = input.required<ChartNode>();
  readonly selected = input<string | null>(null);
  readonly picked = output<string>();
  protected ini = initials;

  protected pick(e: Event, id: string) {
    this.picked.emit(id);
    // The details panel narrows the chart, so keep the picked box in view.
    const box = e.currentTarget as HTMLElement;
    setTimeout(() => box.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }), 50);
  }
}

/** The company's org chart. Pick a box to see who is in it, rename it, add a unit under it, or remove it. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, AdminTabs, Empty, Notice, OrgNode, PageHeader, PlaceEmployee, Select, Side],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('nav.admin')" [subtitle]="i.t('admin.orgSubtitle', { company: s.companyName() })" />
    <nv-admin-tabs />
    @if (msg(); as m) {
      <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
    }
    <div class="grid items-start gap-6" [class]="current() ? 'xl:grid-cols-[minmax(0,1fr)_360px]' : ''">
      <section class="panel min-w-0 overflow-hidden">
        @if (!tree.data()) {
          <nv-empty>{{ i.t('common.loading') }}</nv-empty>
        } @else {
          <p class="m-0 border-b border-line px-5 py-3 text-sm text-ink-muted">{{ i.t('admin.chartHint') }}</p>
          <div class="overflow-x-auto p-6">
            <div class="org-tree mx-auto w-max min-w-full">
              <ul>
                @for (r of chart(); track r.unit.id) {
                  <li><nv-org-node [node]="r" [selected]="selectedId()" (picked)="pick($event)" /></li>
                }
              </ul>
            </div>
          </div>
        }
      </section>

      @if (current(); as n) {
        <nv-side [heading]="n.unit.name" (closed)="pick(null)">
          <div class="px-5 py-4">
            <div class="flex flex-wrap items-center gap-2">
              <span class="chip">{{ i.t('kinds.' + n.unit.kind) }}</span>
              @if (n.unit.parentId) {
                <span class="text-sm text-ink-muted">{{ path() }}</span>
              }
            </div>
            @if (editing()) {
              <form class="mt-3 flex flex-wrap items-center gap-2" (submit)="$event.preventDefault(); rename(n)">
                <input class="input min-w-0 flex-1" name="name" required maxlength="80" [attr.aria-label]="i.t('admin.unitName')" [(ngModel)]="draft" />
                <button type="submit" class="btn btn-secondary btn-sm" [disabled]="!draft.trim() || busy()">{{ i.t('common.save') }}</button>
                <button type="button" class="btn btn-ghost btn-sm" (click)="editing.set(false)">{{ i.t('common.cancel') }}</button>
              </form>
            } @else {
              <div class="mt-3 flex flex-wrap gap-2">
                <button type="button" class="btn btn-secondary btn-sm" (click)="startRename(n)">{{ i.t('admin.rename') }}</button>
                @if (n.unit.parentId) {
                  <button type="button" class="btn btn-ghost btn-sm text-urgent! hover:bg-urgent-soft!" [disabled]="busy()" (click)="remove(n)">{{ i.t('admin.removeUnit') }}</button>
                }
              </div>
            }
          </div>

          <div class="px-5 py-4">
            <h3 class="m-0 mb-2 text-sm font-semibold">{{ i.t('admin.whoIsHere') }}</h3>
            <ul class="m-0 flex list-none flex-col gap-2 p-0">
              @for (p of n.people; track p.membershipId) {
                <li class="flex items-center gap-2">
                  <span aria-hidden="true" class="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-sunken text-[11px] font-semibold text-ink-muted">{{ ini(p.name) }}</span>
                  <a class="link min-w-0 flex-1 truncate text-sm" [routerLink]="['/people', p.userId]">{{ p.name }}</a>
                  <span class="text-xs text-ink-muted">{{ i.t('roles.' + p.role) }}</span>
                </li>
              } @empty {
                <li class="text-sm text-ink-muted">{{ i.t('admin.empty') }}</li>
              }
            </ul>
          </div>

          @if (s.modules().has('hr') && tree.data(); as t) {
            @for (key of [n.unit.id]; track key) {
              <nv-place-employee [tree]="t" [unitId]="n.unit.id" (placed)="placed()" />
            }
          }

          @if (kindsUnder(n.unit.kind).length) {
            <form class="flex flex-col gap-3 px-5 py-4" (submit)="$event.preventDefault(); add(n)">
              <h3 class="m-0 text-sm font-semibold">{{ i.t('admin.addUnderThis') }}</h3>
              <label class="field">{{ i.t('admin.kind') }}
                <nv-select name="kind" [options]="kindOptions[n.unit.kind]" [(ngModel)]="newKind" />
              </label>
              <label class="field">{{ i.t('admin.unitName') }}<input class="input" name="newName" required maxlength="80" [(ngModel)]="newName" /></label>
              <button type="submit" class="btn btn-primary" [disabled]="!newName.trim() || busy()">{{ i.t('admin.addUnit') }}</button>
            </form>
          }
        </nv-side>
      }
    </div>
  `,
})
export class OrgPage {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  protected readonly s = inject(Session);
  private readonly registry = inject(QueryRegistry);
  protected readonly tree = query(() => ['tree'], () => api.org.tree());
  protected readonly chart = computed(() => {
    const t = this.tree.data();
    return t ? buildChart(t.units, t.people) : [];
  });
  private readonly nodes = computed(() => {
    const map = new Map<string, ChartNode>();
    const walk = (n: ChartNode) => {
      map.set(n.unit.id, n);
      n.children.forEach(walk);
    };
    this.chart().forEach(walk);
    return map;
  });
  protected readonly selectedId = signal<string | null>(null);
  protected readonly current = computed(() => {
    const id = this.selectedId();
    return id ? (this.nodes().get(id) ?? null) : null;
  });
  protected readonly path = computed(() => {
    const n = this.current();
    return n ? unitPath(this.tree.data()?.units ?? [], n.unit.id) : '';
  });
  protected readonly msg = signal<Msg>(null);
  protected readonly busy = signal(false);
  protected readonly editing = signal(false);
  protected draft = '';
  protected newName = '';
  protected newKind: OrgUnitKind = 'TEAM';
  protected ini = initials;

  protected readonly kindOptions = Object.fromEntries(
    Object.entries(CHILD_KINDS).map(([k, list]) => [k, list.map((c) => ({ value: c, label: this.i.t('kinds.' + c) }))]),
  ) as Record<OrgUnitKind, SelectOption[]>;
  protected kindsUnder(kind: OrgUnitKind) {
    return CHILD_KINDS[kind];
  }
  protected pick(id: string | null) {
    this.selectedId.set(this.selectedId() === id ? null : id);
    this.editing.set(false);
    this.msg.set(null);
    const n = this.current();
    if (n) {
      const kinds = CHILD_KINDS[n.unit.kind];
      this.newKind = n.unit.kind === 'SALES_UNIT' ? 'TEAM' : (kinds[0] ?? 'TEAM');
      this.newName = '';
    }
  }
  protected startRename(n: ChartNode) {
    this.draft = n.unit.name;
    this.editing.set(true);
  }

  private async run(fn: () => Promise<unknown>, ok: string) {
    this.busy.set(true);
    this.msg.set(null);
    try {
      await fn();
      await this.tree.reload();
      this.registry.invalidate('people');
      this.msg.set({ tone: 'success', text: ok });
      return true;
    } catch (e) {
      this.msg.set({ tone: 'error', text: errorMessage(e) });
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async placed() {
    await this.tree.reload();
    this.registry.invalidate('people');
  }
  async rename(n: ChartNode) {
    if (await this.run(() => api.org.renameUnit(n.unit.id, this.draft.trim()), this.i.t('admin.saved'))) this.editing.set(false);
  }
  async add(parent: ChartNode) {
    const ok = await this.run(
      () => api.org.createUnit({ parentId: parent.unit.id, kind: this.newKind, name: this.newName.trim() }),
      this.i.t('admin.unitAdded'),
    );
    if (ok) this.newName = '';
  }
  async remove(n: ChartNode) {
    const parentId = n.unit.parentId;
    const ok = await this.confirm.ask({
      title: this.i.t('confirm.removeUnitTitle', { name: n.unit.name }),
      body: this.i.t('confirm.removeUnitBody'),
      confirm: this.i.t('admin.removeUnit'),
      danger: true,
    });
    if (!ok) return;
    if (await this.run(() => api.org.deleteUnit(n.unit.id), this.i.t('admin.unitRemoved'))) this.selectedId.set(parentId);
  }
}
