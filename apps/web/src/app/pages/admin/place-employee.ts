import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { EmployeeChoice, HandoverChoice, HandoverPlan, OrgTree, Role } from '@nova/shared';
import { api, ApiError, debounced, query } from '../../core/api';
import { hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { ADMIN_ROLES, rankOf, ROLE_RANK, ROLE_UNIT, unitPath } from '../../core/org';
import { Session } from '../../core/session';
import { Flash } from '../../ui/flash';
import { Handover } from '../../ui/handover-dialog';
import { Select, type SelectOption } from '../../ui/select';
import { Notice } from '../../ui/ui';
import { RolePlace } from './role-place';

/**
 * Picks someone who already works in the company and gives them a place, and a login if they have none.
 * Nobody is typed in here: HR adds new people. With `unitId` the place is fixed, such as the box picked in the chart.
 */
@Component({
  selector: 'nv-place-employee',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice, RolePlace, Select],
  host: { class: 'flex flex-col gap-3 px-5 py-4' },
  template: `
    @if (unitId()) {
      <h3 class="m-0 text-sm font-semibold">{{ i.t('hr.pick.title') }}</h3>
    }
    @if (picked(); as e) {
      <form class="flex flex-col gap-3" (ngSubmit)="save(e)">
        <div class="rounded-lg bg-sunken/60 p-3">
          <div class="font-semibold"><bdi>{{ e.name }}</bdi></div>
          <div class="text-[13px] text-ink-muted">{{ now(e) }}</div>
          <button type="button" class="link mt-1 text-[13px]" (click)="pick(null)">{{ i.t('hr.pick.change') }}</button>
        </div>
        @if (e.userId && !e.loginOn) {
          <nv-notice tone="warn">{{ i.t('hr.pick.loginOff') }}</nv-notice>
        } @else {
          @if (!e.userId) {
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.pick.needsLogin') }}</p>
            <label class="field">{{ i.t('admin.email') }}<input class="input" name="email" type="email" dir="ltr" autocomplete="off" required [(ngModel)]="email" /></label>
            <label class="field">
              {{ i.t('admin.password') }}
              <input class="input" name="password" type="text" dir="ltr" autocomplete="new-password" required minlength="10" [(ngModel)]="password" />
              <span class="font-normal text-ink-muted">{{ i.t('admin.passwordHint') }}</span>
            </label>
          }
          @if (unitId()) {
            <label class="field">{{ i.t('admin.role') }}<nv-select name="role" [placeholder]="i.t('admin.choose')" [options]="roleOptions()" [(ngModel)]="role" /></label>
          } @else {
            <nv-role-place [units]="tree().units" [(role)]="role" [(unit)]="unit" />
          }
          @if (e.places.length === 1) {
            <label class="field">{{ i.t('hr.pick.how') }}<nv-select name="how" [options]="hows" [(ngModel)]="how" /></label>
          }
          <button type="submit" class="btn btn-primary" [disabled]="busy() || !ready(e)">{{ i.t(e.userId ? 'hr.pick.go' : 'hr.pick.create') }}</button>
        }
      </form>
    } @else {
      <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.pick.hint') }}</p>
      <input class="input" type="search" [placeholder]="i.t('hr.pick.search')" [attr.aria-label]="i.t('hr.pick.search')" [(ngModel)]="q" />
      <ul class="m-0 flex max-h-72 list-none flex-col gap-1 overflow-y-auto p-0">
        @for (e of choices(); track e.id) {
          <li>
            <button type="button" class="block w-full cursor-pointer rounded-lg border border-line bg-surface px-3 py-2 text-start text-ink hover:bg-sunken" (click)="pick(e)">
              <span class="block font-medium"><bdi>{{ e.name }}</bdi></span>
              <span class="block text-xs text-ink-muted">@if (e.jobTitle) {<bdi>{{ e.jobTitle }}</bdi> · }{{ now(e) }}</span>
            </button>
          </li>
        } @empty {
          <li class="text-sm text-ink-muted">{{ i.t(list.data() ? 'hr.pick.none' : 'common.loading') }}</li>
        }
      </ul>
    }
    @if (error()) {
      <nv-notice tone="error">{{ error() }}</nv-notice>
    }
  `,
})
export class PlaceEmployee {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  private readonly handover = inject(Handover);
  private readonly flash = inject(Flash);
  readonly tree = input.required<OrgTree>();
  readonly unitId = input<string>();
  /** The placed person's user id. */
  readonly placed = output<string>();
  protected readonly q = signal('');
  private readonly qd = debounced(this.q);
  protected readonly list = query(() => ['employee-choices', this.qd().trim()], () => api.hr.choices(this.qd().trim() || undefined));
  /** Whoever already sits in the picked box is listed above, so they are left out here. */
  protected readonly choices = computed(() => (this.list.data() ?? []).filter((e) => !this.unitId() || !e.places.some((p) => p.orgUnitId === this.unitId())));
  protected readonly picked = signal<EmployeeChoice | null>(null);
  protected readonly role = signal<Role | ''>('');
  protected readonly unit = signal('');
  protected readonly how = signal<'MOVE' | 'ALSO'>('MOVE');
  protected email = '';
  protected password = '';
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly hows: SelectOption[] = [
    { value: 'MOVE', label: this.i.t('hr.pick.move') },
    { value: 'ALSO', label: this.i.t('hr.pick.also') },
  ];
  /** Roles below your own that suit this kind of unit. */
  protected readonly roleOptions = computed<SelectOption[]>(() => {
    const kind = this.tree().units.find((u) => u.id === this.unitId())?.kind;
    const mine = rankOf(this.s.roles(), this.s.has('CEO'));
    return ADMIN_ROLES.filter((r) => ROLE_RANK[r] < mine && (!ROLE_UNIT[r] || (kind && ROLE_UNIT[r].includes(kind)))).map((r) => ({ value: r, label: this.i.t('roles.' + r) }));
  });

  protected now(e: EmployeeChoice): string {
    if (!e.userId) return this.i.t('hr.noLogin');
    if (!e.places.length) return this.i.t('hr.pick.noPlace');
    return this.i.t('hr.pick.here', { places: e.places.map((p) => `${this.i.t('roles.' + p.role)}, ${p.unit}`).join(' · ') });
  }
  protected pick(e: EmployeeChoice | null) {
    this.picked.set(e);
    this.error.set('');
    this.role.set('');
    this.how.set('MOVE');
    this.email = this.password = '';
  }
  private target() {
    return this.unitId() ?? this.unit();
  }
  protected ready(e: EmployeeChoice) {
    return !!this.role() && !!this.target() && (!!e.userId || (this.email.includes('@') && this.password.length >= 10));
  }

  protected async save(e: EmployeeChoice, handover?: HandoverChoice): Promise<void> {
    const role = this.role();
    const orgUnitId = this.target();
    const companyId = this.s.me()?.activeCompanyId;
    if (!role || !orgUnitId || !companyId) return;
    this.busy.set(true);
    this.error.set('');
    try {
      let userId = e.userId;
      if (!userId) userId = (await api.org.createUser({ employeeId: e.id, email: this.email, password: this.password, role, orgUnitId })).id;
      else if (e.places.length === 1 && this.how() === 'MOVE') await api.org.moveMembership(e.places[0]!.membershipId, { role, orgUnitId, handover });
      else await api.org.addMembership({ userId, companyId, orgUnitId, role });
      this.flash.show(this.i.t('hr.pick.placed', { name: e.name, unit: unitPath(this.tree().units, orgUnitId) }));
      this.pick(null);
      void this.list.reload();
      this.placed.emit(userId);
    } catch (x) {
      const body = x instanceof ApiError ? (x.body as { code?: string; plan?: HandoverPlan } | undefined) : undefined;
      if (body?.code === 'OPEN_LEADS' && body.plan && !handover) {
        const choice = await this.handover.ask({ name: e.name, plan: body.plan, confirm: this.i.t('handover.move') });
        if (choice) return await this.save(e, choice);
      } else this.error.set(hrMessage(this.i, x));
    } finally {
      this.busy.set(false);
    }
  }
}
