import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { OrgUnitItem, OrgUnitKind } from '@nova/shared';
import { api, errorMessage, query, QueryRegistry } from '../../core/api';
import { I18n } from '../../core/i18n';
import { CHILD_KINDS, flattenTree } from '../../core/org';
import { Session } from '../../core/session';
import { Empty, Notice, PageHeader, type Msg } from '../../ui/ui';
import { AdminTabs } from './tabs';

/** The company's tree, with who sits where. Add units under any unit, rename them, remove empty ones. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, AdminTabs, Empty, Notice, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('nav.admin')" [subtitle]="i.t('admin.orgSubtitle', { company: s.companyName() })" />
    <nv-admin-tabs />
    @if (msg(); as m) {
      <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
    }
    <section class="panel overflow-hidden">
      @if (!tree.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (u of rows(); track u.id) {
            <li class="border-b border-line last:border-b-0">
              <div class="flex flex-wrap items-start gap-3 py-3 pe-5" [style.padding-inline-start.px]="20 + u.depth * 28">
                <div class="min-w-0 flex-[1_1_260px]">
                  @if (editing() === u.id) {
                    <form class="flex flex-wrap items-center gap-2" (submit)="$event.preventDefault(); rename(u)">
                      <input class="input" name="name" required maxlength="80" [attr.aria-label]="i.t('admin.unitName')" [(ngModel)]="draft" />
                      <button type="submit" class="btn btn-secondary btn-sm" [disabled]="!draft.trim() || busy()">{{ i.t('common.save') }}</button>
                      <button type="button" class="btn btn-ghost btn-sm" (click)="editing.set(null)">{{ i.t('common.cancel') }}</button>
                    </form>
                  } @else {
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-semibold" [class.text-lg]="u.depth === 0">{{ u.name }}</span>
                      <span class="chip">{{ i.t('kinds.' + u.kind) }}</span>
                    </div>
                  }
                  <div class="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-ink-muted">
                    @for (p of peopleIn(u.id); track p.membershipId) {
                      <span>{{ p.name }} <span class="text-xs">({{ i.t('roles.' + p.role) }})</span></span>
                    } @empty {
                      @if (u.depth > 0) {
                        <span>{{ i.t('admin.empty') }}</span>
                      }
                    }
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-1">
                  @if (kindsUnder(u.kind).length) {
                    <button type="button" class="btn btn-ghost btn-sm" (click)="startAdd(u)">+ {{ i.t('admin.addUnit') }}</button>
                  }
                  <button type="button" class="btn btn-ghost btn-sm" (click)="startRename(u)">{{ i.t('admin.rename') }}</button>
                  @if (u.parentId) {
                    <button type="button" class="btn btn-ghost btn-sm text-urgent! hover:bg-urgent-soft!" [disabled]="busy()" (click)="remove(u)">{{ i.t('admin.removeUnit') }}</button>
                  }
                </div>
              </div>
              @if (addingUnder() === u.id) {
                <form
                  class="flex flex-wrap items-end gap-3 border-t border-dashed border-line bg-sunken/50 py-3 pe-5"
                  [style.padding-inline-start.px]="20 + (u.depth + 1) * 28"
                  (submit)="$event.preventDefault(); add(u)"
                >
                  <label class="field">{{ i.t('admin.kind') }}
                    <select class="input" name="kind" [(ngModel)]="newKind">
                      @for (k of kindsUnder(u.kind); track k) {
                        <option [value]="k">{{ i.t('kinds.' + k) }}</option>
                      }
                    </select>
                  </label>
                  <label class="field">{{ i.t('admin.unitName') }}<input class="input" name="newName" required maxlength="80" [(ngModel)]="newName" /></label>
                  <button type="submit" class="btn btn-primary" [disabled]="!newName.trim() || busy()">{{ i.t('admin.addUnit') }}</button>
                  <button type="button" class="btn btn-ghost" (click)="addingUnder.set(null)">{{ i.t('common.cancel') }}</button>
                </form>
              }
            </li>
          }
        </ul>
      }
    </section>
  `,
})
export class OrgPage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly registry = inject(QueryRegistry);
  protected readonly tree = query(() => ['tree'], () => api.org.tree());
  protected readonly rows = computed(() => flattenTree(this.tree.data()?.units ?? []));
  protected readonly msg = signal<Msg>(null);
  protected readonly busy = signal(false);
  protected readonly editing = signal<string | null>(null);
  protected readonly addingUnder = signal<string | null>(null);
  protected draft = '';
  protected newName = '';
  protected newKind: OrgUnitKind = 'TEAM';

  protected peopleIn(unitId: string) {
    return (this.tree.data()?.people ?? []).filter((p) => p.orgUnitId === unitId && p.isActive);
  }
  protected kindsUnder(kind: OrgUnitKind) {
    return CHILD_KINDS[kind];
  }
  protected startRename(u: OrgUnitItem) {
    this.draft = u.name;
    this.addingUnder.set(null);
    this.editing.set(u.id);
  }
  protected startAdd(u: OrgUnitItem) {
    const kinds = CHILD_KINDS[u.kind];
    this.newKind = kinds.includes('TEAM') && u.kind === 'SALES_UNIT' ? 'TEAM' : kinds[0];
    this.newName = '';
    this.editing.set(null);
    this.addingUnder.set(u.id);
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

  async rename(u: OrgUnitItem) {
    if (await this.run(() => api.org.renameUnit(u.id, this.draft.trim()), this.i.t('admin.saved'))) this.editing.set(null);
  }
  async add(parent: OrgUnitItem) {
    const ok = await this.run(() => api.org.createUnit({ parentId: parent.id, kind: this.newKind, name: this.newName.trim() }), this.i.t('admin.unitAdded'));
    if (ok) this.addingUnder.set(null);
  }
  async remove(u: OrgUnitItem) {
    await this.run(() => api.org.deleteUnit(u.id), this.i.t('admin.unitRemoved'));
  }
}
