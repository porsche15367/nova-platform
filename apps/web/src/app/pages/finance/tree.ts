import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { fmtEgp, naturalBalance, type AccountItem } from '@nova/shared';
import { api, query } from '../../core/api';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PanelTitle } from '../../ui/ui';
import { Books } from './books';

type Node = AccountItem & { depth: number; hasChildren: boolean };
type Panel = { kind: 'add'; parent: AccountItem } | { kind: 'edit'; item: Node } | null;

/** The tree of accounts: groups that add up, and the accounts at the ends that take entries. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, Icon, Notice, PanelTitle, Select],
  host: { class: 'contents' },
  template: `
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3 text-[13px] text-ink-muted">
        <p class="m-0 flex-[1_1_320px]">{{ i.t('fin.treeHint') }} {{ i.t('fin.moneyHint') }}</p>
        <button type="button" class="link" (click)="toggleAll()">{{ folded().size ? i.t('fin.expandAll') : i.t('fin.collapseAll') }}</button>
      </div>
      @if (q.error() && !q.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(q.error()) }}</nv-notice>
      } @else if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-2">
          @for (a of visible(); track a.id) {
            <li class="flex min-h-11 flex-wrap items-center gap-x-3 rounded-md px-2 hover:bg-sunken" [style.padding-inline-start.px]="8 + a.depth * 20" [class.opacity-60]="!a.active">
              @if (a.hasChildren) {
                <button type="button" class="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-start text-ink" [attr.aria-expanded]="!folded().has(a.id)" (click)="toggle(a.id)">
                  <nv-icon name="chevron" [size]="16" class="text-ink-muted transition-transform" [class]="folded().has(a.id) ? '-rotate-90 rtl:rotate-90' : ''" />
                  <span class="tabular text-ink-muted" dir="ltr">{{ a.code }}</span>
                  <span class="truncate max-sm:whitespace-normal font-semibold">{{ b.name(a) }}</span>
                </button>
              } @else {
                <a class="flex min-h-11 min-w-0 flex-1 items-center gap-2 ps-6 text-ink no-underline" [routerLink]="a.isLeaf ? ['/accounting/tree', a.id] : null">
                  <span class="tabular text-ink-muted" dir="ltr">{{ a.code }}</span>
                  <span class="truncate max-sm:whitespace-normal" [class.font-semibold]="!a.isLeaf">{{ b.name(a) }}</span>
                </a>
              }
              @if (a.moneyKind) {
                <span class="chip bg-clock-soft! text-clock-ink!">{{ i.t('fin.moneyChip') }}</span>
              }
              @if (!a.active) {
                <span class="chip">{{ i.t('fin.closed') }}</span>
              }
              <span class="tabular ms-auto whitespace-nowrap" [class.font-semibold]="!a.isLeaf" [class.text-ink-muted]="!a.balance" dir="ltr">{{ egp(natural(a)) }}</span>
              @if (b.canWrite()) {
                <span class="flex w-48 justify-end gap-1 max-sm:w-full">
                  @if (a.active && (!a.isLeaf || !a.used)) {
                    <button type="button" class="btn btn-ghost btn-sm whitespace-nowrap" [attr.aria-label]="i.t('fin.addUnderOf', { name: b.name(a) })" (click)="open({ kind: 'add', parent: a })">{{ i.t('fin.addUnder') }}</button>
                  }
                  @if (a.parentId) {
                    <button type="button" class="btn btn-ghost btn-sm whitespace-nowrap" [attr.aria-label]="i.t('common.edit') + ' ' + b.name(a)" (click)="open({ kind: 'edit', item: a })">{{ i.t('common.edit') }}</button>
                  }
                </span>
              }
            </li>
          }
        </ul>
      }
    </section>

    @if (panel(); as p) {
      <section class="fixed inset-y-0 end-0 z-40 flex w-[420px] max-w-full flex-col overflow-y-auto border-s border-line bg-surface shadow-2xl" role="dialog" [attr.aria-label]="panelTitle()" animate.enter="nv-slide-in" animate.leave="nv-leave" (keydown.escape)="panel.set(null)">
        <nv-panel-title>
          {{ panelTitle() }}
          <button aside type="button" class="btn btn-ghost btn-sm" (click)="panel.set(null)">{{ i.t('common.close') }}</button>
        </nv-panel-title>
        <form #f="ngForm" class="flex flex-col gap-3 px-5 py-4" (ngSubmit)="save(f)">
          @if (p.kind === 'add' && p.parent.isLeaf) {
            <nv-notice>{{ i.t('fin.willSplit', { name: b.name(p.parent) }) }}</nv-notice>
          }
          <label class="field">{{ i.t('fin.nameAr') }}<input class="input" name="nameAr" dir="rtl" required minlength="2" maxlength="120" [ngModel]="p.kind === 'edit' ? p.item.nameAr : ''" /></label>
          <label class="field">{{ i.t('fin.nameEn') }}<input class="input" name="nameEn" dir="ltr" required minlength="2" maxlength="120" [ngModel]="p.kind === 'edit' ? p.item.nameEn : ''" /></label>
          @if (p.kind === 'add') {
            <label class="field">{{ i.t('fin.kind') }}<nv-select name="kind" [options]="kinds" [ngModel]="'leaf'" /></label>
          }
          @if (p.kind === 'add' || !p.item.hasChildren) {
            <label class="field">
              {{ i.t('fin.code') }}<input class="input" name="code" dir="ltr" inputmode="numeric" pattern="[0-9]{2,12}" [required]="p.kind === 'edit'" [ngModel]="p.kind === 'edit' ? p.item.code : ''" />
              @if (p.kind === 'add') {
                <span class="font-normal text-ink-muted">{{ i.t('fin.codeHint', { code: p.parent.code }) }}</span>
              }
            </label>
          }
          @if (p.kind === 'add' && p.parent.moneyKind) {
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t('fin.moneyNote') }}</p>
          }
          @if (error()) {
            <nv-notice tone="error">{{ error() }}</nv-notice>
          }
          <div class="flex flex-wrap items-center gap-2">
            <button type="submit" class="btn btn-primary" [disabled]="f.invalid || busy()">{{ i.t('common.save') }}</button>
            @if (p.kind === 'edit') {
              @if (p.item.active && (p.item.used || p.item.hasChildren)) {
                <button type="button" class="btn btn-move ms-auto" [disabled]="busy()" (click)="close(p.item)">{{ i.t('fin.closeAccount') }}</button>
              } @else if (!p.item.active) {
                <button type="button" class="btn btn-secondary ms-auto" [disabled]="busy()" (click)="setActive(p.item, true)">{{ i.t('fin.reopenAccount') }}</button>
              } @else {
                <button type="button" class="btn btn-move ms-auto" [disabled]="busy()" (click)="remove(p.item)">{{ i.t('common.delete') }}</button>
              }
            }
          </div>
        </form>
      </section>
    }
  `,
})
export class TreePage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  protected readonly egp = fmtEgp;
  protected readonly natural = (a: AccountItem) => naturalBalance(a.type, a.balance);
  protected readonly q = query(() => ['fin-accounts'], () => api.finance.accounts());
  protected readonly folded = signal<ReadonlySet<string>>(new Set());
  protected readonly panel = signal<Panel>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly kinds: SelectOption[] = [
    { value: 'leaf', label: this.i.t('fin.leaf') },
    { value: 'group', label: this.i.t('fin.group') },
  ];

  /** Accounts come in code order, so each one's parent is already placed. */
  private readonly nodes = computed<Node[]>(() => {
    const all = this.q.data() ?? [];
    const parents = new Set(all.map((a) => a.parentId));
    const depth = new Map<string, number>();
    return all.map((a) => {
      const d = a.parentId ? (depth.get(a.parentId) ?? 0) + 1 : 0;
      depth.set(a.id, d);
      return { ...a, depth: d, hasChildren: parents.has(a.id) };
    });
  });
  protected readonly visible = computed(() => {
    const hidden = new Set<string>();
    return this.nodes().filter((n) => {
      const hide = !!n.parentId && (hidden.has(n.parentId) || this.folded().has(n.parentId));
      if (hide) hidden.add(n.id);
      return !hide;
    });
  });
  protected readonly panelTitle = computed(() => {
    const p = this.panel();
    return p?.kind === 'add' ? this.i.t('fin.addUnderOf', { name: this.b.name(p.parent) }) : this.i.t('fin.editAccount');
  });

  protected toggle(id: string) {
    this.folded.update((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }
  protected toggleAll() {
    this.folded.update((s) => new Set(s.size ? [] : this.nodes().filter((n) => n.hasChildren && n.depth > 0).map((n) => n.id)));
  }
  protected open(p: Panel) {
    this.error.set('');
    this.panel.set(p);
  }

  private async run(work: () => Promise<unknown>, done: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await work();
      await this.q.reload();
      this.panel.set(null);
      this.flash.show(done);
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected save(f: NgForm) {
    const p = this.panel();
    if (!p || f.invalid) return;
    const v = f.value as { nameEn: string; nameAr: string; code?: string; kind?: string };
    const names = { nameEn: v.nameEn, nameAr: v.nameAr };
    if (p.kind === 'edit') return void this.run(() => api.finance.updateAccount(p.item.id, { ...names, code: v.code || undefined }), this.i.t('fin.saved'));
    void this.run(
      () => api.finance.createAccount({ parentId: p.parent.id, ...names, code: v.code || undefined, isLeaf: v.kind !== 'group' }),
      this.i.t('fin.added', { name: this.b.name(names) }),
    );
  }
  protected setActive(a: AccountItem, active: boolean) {
    void this.run(() => api.finance.updateAccount(a.id, { active }), this.i.t('fin.saved'));
  }
  protected async close(a: AccountItem) {
    if (await this.confirm.ask({ title: `${this.i.t('fin.closeAccount')}: ${this.b.name(a)}`, body: this.i.t('fin.closeBody'), confirm: this.i.t('fin.closeAccount'), danger: true })) this.setActive(a, false);
  }
  protected async remove(a: AccountItem) {
    if (await this.confirm.ask({ title: this.i.t('confirm.deleteTitle', { name: this.b.name(a) }), body: this.i.t('confirm.deleteBody'), confirm: this.i.t('common.delete'), danger: true }))
      void this.run(() => api.finance.deleteAccount(a.id), this.i.t('fin.deleted'));
  }
}
