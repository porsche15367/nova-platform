import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { I18n } from '../../core/i18n';
import { Session } from '../../core/session';

@Component({
  selector: 'nv-admin-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav [attr.aria-label]="i.t('nav.admin')" class="flex gap-1 overflow-x-auto border-b border-line">
      @for (tab of tabs(); track tab.href) {
        <a
          [routerLink]="tab.href"
          routerLinkActive="border-action! text-action!"
          ariaCurrentWhenActive="page"
          class="border-b-2 whitespace-nowrap border-transparent px-4 max-sm:px-2.5 py-2.5 text-sm font-semibold text-ink-muted no-underline hover:text-ink"
        >
          {{ tab.label }}
        </a>
      }
    </nav>
  `,
})
export class AdminTabs {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  protected readonly tabs = computed(() => [
    { href: '/admin/people', label: this.i.t('admin.people') },
    { href: '/admin/org', label: this.i.t('admin.org') },
    ...(this.s.has('CEO') ? [{ href: '/admin/companies', label: this.i.t('admin.companies') }] : []),
    ...(this.s.has('CEO', 'GM') ? [{ href: '/admin/changes', label: this.i.t('audit.title') }] : []),
  ]);
}
