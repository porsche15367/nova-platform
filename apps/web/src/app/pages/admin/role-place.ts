import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import type { OrgUnitItem, Role } from '@nova/shared';
import { I18n } from '../../core/i18n';
import { ADMIN_ROLES, rankOf, ROLE_RANK, unitPath, unitsForRole } from '../../core/org';
import { Session } from '../../core/session';
import { Select, type SelectOption } from '../../ui/select';

/** Pick a role and a unit that suits it: salesmen and team leaders go in teams, sales managers in sales units. */
@Component({
  selector: 'nv-role-place',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Select],
  host: { class: 'grid gap-3' },
  template: `
    <label class="field">{{ i.t('admin.role') }}
      <nv-select [placeholder]="i.t('admin.choose')" [value]="role()" [options]="roleOptions" (valueChange)="pickRole($event)" />
    </label>
    <label class="field">{{ i.t('admin.placeIn') }}
      <nv-select [placeholder]="i.t('admin.choose')" [disabled]="!role()" [value]="unit()" [options]="unitOptions()" (valueChange)="unit.set($event)" />
    </label>
  `,
})
export class RolePlace {
  protected readonly i = inject(I18n);
  readonly units = input.required<OrgUnitItem[]>();
  readonly role = model<Role | ''>('');
  readonly unit = model('');
  private readonly s = inject(Session);
  /** Only roles below your own: the server refuses the rest. */
  protected readonly roleOptions: SelectOption[] = ADMIN_ROLES.filter((r) => ROLE_RANK[r] < rankOf(this.s.roles(), this.s.has('CEO'))).map((r) => ({
    value: r,
    label: this.i.t('roles.' + r),
  }));
  protected readonly unitOptions = computed<SelectOption[]>(() =>
    unitsForRole(this.units(), this.role()).map((u) => ({ value: u.id, label: unitPath(this.units(), u.id) })),
  );
  protected pickRole(value: string) {
    const r = value as Role;
    this.role.set(r);
    if (this.unit() && !unitsForRole(this.units(), r).some((u) => u.id === this.unit())) this.unit.set('');
  }
}
