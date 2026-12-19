import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import type { OrgUnitItem, Role } from '@nova/shared';
import { I18n } from '../../core/i18n';
import { ADMIN_ROLES, unitPath, unitsForRole } from '../../core/org';

/** Pick a role and a unit that suits it: salesmen and team leaders go in teams, sales managers in sales units. */
@Component({
  selector: 'nv-role-place',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-3' },
  template: `
    <label class="field">{{ i.t('admin.role') }}
      <select class="input" (change)="pickRole($event)">
        <option value="" disabled [selected]="!role()">{{ i.t('admin.choose') }}</option>
        @for (r of roles; track r) {
          <option [value]="r" [selected]="r === role()">{{ i.t('roles.' + r) }}</option>
        }
      </select>
    </label>
    <label class="field">{{ i.t('admin.placeIn') }}
      <select class="input" [disabled]="!role()" (change)="unit.set($any($event.target).value)">
        <option value="" disabled [selected]="!unit()">{{ i.t('admin.choose') }}</option>
        @for (u of options(); track u.id) {
          <option [value]="u.id" [selected]="u.id === unit()">{{ path(u.id) }}</option>
        }
      </select>
    </label>
  `,
})
export class RolePlace {
  protected readonly i = inject(I18n);
  readonly units = input.required<OrgUnitItem[]>();
  readonly role = model<Role | ''>('');
  readonly unit = model('');
  protected readonly roles = ADMIN_ROLES;
  protected readonly options = computed(() => unitsForRole(this.units(), this.role()));
  protected path(id: string) {
    return unitPath(this.units(), id);
  }
  protected pickRole(ev: Event) {
    const r = (ev.target as HTMLSelectElement).value as Role;
    this.role.set(r);
    if (this.unit() && !unitsForRole(this.units(), r).some((u) => u.id === this.unit())) this.unit.set('');
  }
}
