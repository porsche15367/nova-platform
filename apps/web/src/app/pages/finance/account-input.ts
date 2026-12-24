import { ChangeDetectionStrategy, Component, computed, inject, Injectable, input, output, signal } from '@angular/core';
import { BrnDialogService, BrnDialogTitle, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { firstValueFrom } from 'rxjs';
import { westernDigits, type AccountItem } from '@nova/shared';
import { api, query } from '../../core/api';
import { Icon } from '../../ui/icons';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';

export interface AccountOption {
  id: string;
  code: string;
  label: string;
}
interface Ctx {
  /** The popup opens outside the accounting pages, so they hand it over. */
  books: Books;
  /** The accounts that can be chosen here. The rest of the tree is left out. */
  allowed: Set<string>;
  close: (id?: string) => void;
}

/** The tree as a popup: the groups show where each account belongs, and the accounts at the ends can be chosen. */
@Component({
  selector: 'nv-account-tree-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BrnDialogTitle, Empty, Icon, Notice],
  host: { class: 'nv-dialog flex h-[min(640px,calc(100dvh-2rem))] w-[min(520px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[16px] border border-line bg-surface shadow-xl' },
  template: `
    <div class="flex flex-col gap-3 border-b border-line p-4">
      <div class="flex items-center justify-between gap-3">
        <h2 brnDialogTitle class="m-0 text-lg leading-7 font-semibold">{{ i.t('fin.fromTree') }}</h2>
        <button type="button" class="grid h-11 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink-muted hover:bg-sunken" [attr.aria-label]="i.t('common.cancel')" (click)="c.close()"><nv-icon name="x" /></button>
      </div>
      <input class="input" type="search" autocomplete="off" data-autofocus [placeholder]="i.t('fin.pickAccount')" [attr.aria-label]="i.t('fin.pickAccount')" [value]="text()" (input)="text.set($any($event.target).value)" />
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      @if (q.error() && !q.data()) {
        <nv-notice tone="error">{{ b.error(q.error()) }}</nv-notice>
      } @else if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (a of rows(); track a.id) {
            <li>
              @if (a.isLeaf) {
                <button type="button" class="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent py-1 pe-3 text-start text-ink hover:bg-sunken" [style.padding-inline-start.px]="12 + a.depth * 20" (click)="c.close(a.id)">
                  <span class="tabular text-ink-muted" dir="ltr">{{ a.code }}</span><span>{{ b.name(a) }}</span>
                </button>
              } @else {
                <div class="flex items-center gap-2 pt-3 pb-1 font-semibold" [style.padding-inline-start.px]="12 + a.depth * 20"><span class="tabular text-ink-muted" dir="ltr">{{ a.code }}</span><span>{{ b.name(a) }}</span></div>
              }
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('fin.noAccount') }}</nv-empty></li>
          }
        </ul>
      }
    </div>
  `,
})
export class AccountTreeDialog {
  protected readonly c = injectBrnDialogContext<Ctx>();
  protected readonly b = this.c.books;
  protected readonly i = this.b.i;
  protected readonly q = query(() => ['fin-accounts'], () => api.finance.accounts());
  protected readonly text = signal('');
  /** The accounts that match, under their groups. A group that matches brings everything in it. */
  protected readonly rows = computed(() => {
    const all = this.q.data() ?? [];
    const by = new Map(all.map((a) => [a.id, a]));
    const up = (a: AccountItem): AccountItem[] => (a.parentId ? [...up(by.get(a.parentId)!), a] : [a]);
    const text = westernDigits(this.text()).trim().toLowerCase();
    const hit = (a: AccountItem) => a.code.startsWith(text) || `${a.nameEn} ${a.nameAr}`.toLowerCase().includes(text);
    const shown = new Set<string>();
    for (const a of all) {
      const path = up(a);
      if (this.c.allowed.has(a.id) && path.some(hit)) for (const x of path) shown.add(x.id);
    }
    return all.filter((a) => shown.has(a.id)).map((a) => ({ ...a, depth: up(a).length - 1 }));
  });
}

@Injectable({ providedIn: 'root' })
export class AccountTree {
  private readonly dialogs = inject(BrnDialogService);

  /** The id of the account chosen, or null when closed without one. */
  async pick(books: Books, allowed: string[]): Promise<string | null> {
    const ref = this.dialogs.open(AccountTreeDialog, undefined, { books, allowed: new Set(allowed) }, { backdropClass: 'nv-dialog-backdrop', autoFocus: '[data-autofocus]' });
    const id = await firstValueFrom(ref.closed$);
    return typeof id === 'string' ? id : null;
  }
}

/** An account: type its code or name, or choose it from the tree. */
@Component({
  selector: 'nv-account-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'flex min-w-0 gap-1' },
  template: `
    <input class="input min-w-0 flex-1" [attr.list]="list()" autocomplete="off" [placeholder]="i.t('fin.pickAccount')" [attr.aria-label]="label()" [value]="value()" (input)="typed.emit($any($event.target).value)" (blur)="left.emit()" />
    <button type="button" class="grid h-10 w-11 shrink-0 cursor-pointer place-items-center rounded-lg border border-line-strong bg-surface max-sm:h-11 text-action hover:bg-sunken" [attr.aria-label]="i.t('fin.fromTree') + ': ' + label()" [title]="i.t('fin.fromTree')" (click)="open()"><nv-icon name="org" /></button>
  `,
})
export class AccountInput {
  private readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly tree = inject(AccountTree);
  readonly value = input.required<string>();
  readonly label = input.required<string>();
  readonly options = input.required<AccountOption[]>();
  /** The id of the datalist with the same options. */
  readonly list = input.required<string>();
  readonly typed = output<string>();
  readonly left = output<void>();

  protected async open() {
    const id = await this.tree.pick(this.b, this.options().map((o) => o.id));
    const o = this.options().find((x) => x.id === id);
    if (o) this.typed.emit(o.label);
  }
}
