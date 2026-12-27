import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { HandoverPlan, OrgTree, PersonItem, Role } from '@nova/shared';
import { api, ApiError, debounced, errorMessage, pagedQuery, query, QueryRegistry } from '../../core/api';
import { LoadMore } from '../../ui/paging';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n';
import { Confirm } from '../../ui/confirm';
import { Handover } from '../../ui/handover-dialog';
import { rankOf, unitPath } from '../../core/org';
import { Session } from '../../core/session';
import { HlmCheckbox } from '../../ui/hlm/checkbox';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PageHeader, PanelTitle, type Msg } from '../../ui/ui';
import { PlaceEmployee } from './place-employee';
import { RolePlace } from './role-place';
import { AdminTabs } from './tabs';

/** Runs one admin action with a busy flag and a message, then refreshes the lists. */
class Action {
  readonly msg = signal<Msg>(null);
  readonly busy = signal(false);
  constructor(private refresh?: () => Promise<void>) {}
  async run(fn: () => Promise<unknown>, ok: string) {
    this.busy.set(true);
    this.msg.set(null);
    try {
      await fn();
      await this.refresh?.();
      this.msg.set({ tone: 'success', text: ok });
      return true;
    } catch (e) {
      this.msg.set({ tone: 'error', text: errorMessage(e) });
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}

/** What the person would leave behind, or null (with the reason on screen) when it can't be read. */
async function planFor(a: Action, userId: string, membershipId?: string): Promise<HandoverPlan | null> {
  a.busy.set(true);
  a.msg.set(null);
  try {
    return await api.org.handoverPlan(userId, membershipId);
  } catch (e) {
    a.msg.set({ tone: 'error', text: errorMessage(e) });
    return null;
  } finally {
    a.busy.set(false);
  }
}

/** The plan the server sends when it refuses because someone must take the open leads first. */
function openLeadsPlan(e: unknown): HandoverPlan | null {
  const body = e instanceof ApiError ? (e.body as { code?: string; plan?: HandoverPlan } | null) : null;
  return body?.code === 'OPEN_LEADS' ? (body.plan ?? null) : null;
}

@Component({
  selector: 'nv-side',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PanelTitle],
  host: { class: 'panel sticky top-6 block overflow-hidden max-xl:static', 'animate.enter': 'nv-slide-in' },
  template: `
    <nv-panel-title>
      {{ heading() }}
      <button aside type="button" class="btn btn-ghost btn-sm" (click)="closed.emit()">{{ i.t('common.close') }}</button>
    </nv-panel-title>
    <div class="flex flex-col divide-y divide-line"><ng-content /></div>
  `,
})
export class Side {
  protected readonly i = inject(I18n);
  readonly heading = input.required<string>();
  readonly closed = output<void>();
}

@Component({
  selector: 'nv-new-person',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice, RolePlace, Side],
  template: `
    <nv-side [heading]="i.t('admin.addPerson')" (closed)="closed.emit()">
      <form class="flex flex-col gap-3 px-5 py-4" (ngSubmit)="save()">
        <label class="field">{{ i.t('manage.name') }}<input class="input" name="name" required minlength="2" [(ngModel)]="f.name" /></label>
        <label class="field">{{ i.t('admin.email') }}<input class="input" name="email" type="email" dir="ltr" autocomplete="off" required [(ngModel)]="f.email" /></label>
        <label class="field">{{ i.t('admin.phone') }}<input class="input" name="phone" type="tel" dir="ltr" [(ngModel)]="f.phone" /></label>
        <label class="field">
          {{ i.t('admin.password') }}
          <input class="input" name="password" type="text" dir="ltr" autocomplete="new-password" required minlength="10" [(ngModel)]="f.password" />
          <span class="font-normal text-ink-muted">{{ i.t('admin.passwordHint') }}</span>
        </label>
        <nv-role-place [units]="tree().units" [(role)]="role" [(unit)]="unit" />
        @if (a.msg(); as m) {
          <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
        }
        <button type="submit" class="btn btn-primary" [disabled]="a.busy() || !role() || !unit()">{{ i.t('admin.addPerson') }}</button>
      </form>
    </nv-side>
  `,
})
export class NewPerson {
  protected readonly i = inject(I18n);
  readonly tree = input.required<OrgTree>();
  readonly closed = output<void>();
  readonly created = output<string>();
  protected f = { name: '', email: '', phone: '', password: '' };
  protected readonly role = signal<Role | ''>('');
  protected readonly unit = signal('');
  protected readonly a = new Action();

  async save() {
    const role = this.role();
    if (!role || !this.unit()) return;
    let id = '';
    const ok = await this.a.run(async () => {
      const u = await api.org.createUser({ ...this.f, phone: this.f.phone || null, role, orgUnitId: this.unit() });
      id = u.id;
    }, this.i.t('admin.created', { name: this.f.name }));
    if (ok) this.created.emit(id);
  }
}

@Component({
  selector: 'nv-person-details',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice],
  host: { class: 'flex flex-col gap-3 px-5 py-4' },
  template: `
    <h3 class="m-0 text-sm font-semibold">{{ i.t('admin.details') }}</h3>
    <form class="flex flex-col gap-3" (ngSubmit)="save()">
      <label class="field">{{ i.t('manage.name') }}<input class="input" name="name" required minlength="2" [(ngModel)]="f.name" /></label>
      <label class="field">{{ i.t('admin.email') }}<input class="input" name="email" type="email" dir="ltr" required [(ngModel)]="f.email" /></label>
      <label class="field">{{ i.t('admin.phone') }}<input class="input" name="phone" type="tel" dir="ltr" [(ngModel)]="f.phone" /></label>
      @if (a.msg(); as m) {
        <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
      }
      <button type="submit" class="btn btn-secondary self-start" [disabled]="a.busy() || !dirty()">{{ i.t('common.save') }}</button>
    </form>
  `,
})
export class PersonDetails {
  protected readonly i = inject(I18n);
  readonly p = input.required<PersonItem>();
  readonly changed = output<void>();
  protected f = { name: '', email: '', phone: '' };
  protected readonly a = new Action(async () => this.changed.emit());
  ngOnInit() {
    const p = this.p();
    this.f = { name: p.name, email: p.email, phone: p.phone ?? '' };
  }
  protected dirty() {
    const p = this.p();
    return this.f.name !== p.name || this.f.email !== p.email || this.f.phone !== (p.phone ?? '');
  }
  async save() {
    await this.a.run(() => api.org.updateUser(this.p().userId, { name: this.f.name, email: this.f.email, phone: this.f.phone || null }), this.i.t('admin.saved'));
  }
}

@Component({
  selector: 'nv-role-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RolePlace],
  host: { class: 'flex flex-col gap-2 rounded-lg bg-sunken/60 p-3' },
  template: `
    <nv-role-place [units]="units()" [(role)]="role" [(unit)]="unit" />
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class="btn btn-secondary btn-sm" [disabled]="busy() || !changedPlace() || !role() || !unit()" (click)="move.emit({ role: $any(role()), orgUnitId: unit() })">
        {{ i.t('admin.move') }}
      </button>
      <button type="button" class="btn btn-ghost btn-sm text-urgent! hover:bg-urgent-soft!" [disabled]="busy()" (click)="remove.emit()">{{ i.t('admin.remove') }}</button>
    </div>
  `,
})
export class RoleRow {
  protected readonly i = inject(I18n);
  readonly r = input.required<PersonItem['roles'][number]>();
  readonly units = input.required<OrgTree['units']>();
  readonly busy = input(false);
  readonly move = output<{ role: Role; orgUnitId: string }>();
  readonly remove = output<void>();
  protected readonly role = signal<Role | ''>('');
  protected readonly unit = signal('');
  protected readonly changedPlace = computed(() => this.role() !== this.r().role || this.unit() !== this.r().orgUnitId);
  ngOnInit() {
    this.role.set(this.r().role);
    this.unit.set(this.r().orgUnitId);
  }
}

@Component({
  selector: 'nv-placement',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice, RolePlace, RoleRow],
  host: { class: 'flex flex-col gap-3 px-5 py-4' },
  template: `
    <h3 class="m-0 text-sm font-semibold">{{ i.t('admin.placement') }}</h3>
    @if (!canEdit()) {
      <ul class="m-0 flex list-none flex-col gap-1 p-0 text-sm">
        @for (r of p().roles; track r.membershipId) {
          <li>{{ i.t('roles.' + r.role) }}<span class="text-[13px] text-ink-muted"> · {{ path(r.orgUnitId) }}</span></li>
        }
      </ul>
    } @else {
    @for (r of p().roles; track r.membershipId) {
      <nv-role-row [r]="r" [units]="tree().units" [busy]="a.busy()" (move)="move(r.membershipId, $event)" (remove)="remove(r.membershipId)" />
    }
    @if (adding()) {
      <form class="flex flex-col gap-3 rounded-lg border border-dashed border-line-strong p-3" (submit)="$event.preventDefault(); add()">
        <nv-role-place [units]="tree().units" [(role)]="role" [(unit)]="unit" />
        <button type="submit" class="btn btn-secondary self-start" [disabled]="!role() || !unit() || a.busy()">{{ i.t('admin.addRole') }}</button>
      </form>
    } @else {
      <button type="button" class="btn btn-ghost self-start px-0" (click)="adding.set(true)">+ {{ i.t('admin.addRole') }}</button>
    }
    }
    @if (a.msg(); as m) {
      <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
    }
  `,
})
export class Placement {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  readonly p = input.required<PersonItem>();
  readonly tree = input.required<OrgTree>();
  /** False when this person's roles are at or above yours, or they are you: shown, but not changeable. */
  readonly canEdit = input(true);
  readonly changed = output<void>();
  protected readonly adding = signal(false);
  protected path(id: string) {
    return unitPath(this.tree().units, id);
  }
  protected readonly role = signal<Role | ''>('');
  protected readonly unit = signal('');
  protected readonly a = new Action(async () => this.changed.emit());
  private readonly confirm = inject(Confirm);
  ngOnInit() {
    this.adding.set(this.canEdit() && this.p().roles.length === 0);
  }
  private readonly handover = inject(Handover);
  /** Moving to another team keeps their leads. A new role leaves them behind, and then the server asks who takes them. */
  async move(id: string, to: { role: Role; orgUnitId: string }) {
    let plan: HandoverPlan | null = null;
    await this.a.run(
      () =>
        api.org.moveMembership(id, to).catch((e: unknown) => {
          plan = plan ?? openLeadsPlan(e);
          if (!plan) throw e;
        }),
      this.i.t('admin.saved'),
    );
    if (!plan) return;
    this.a.msg.set(null);
    const choice = await this.handover.ask({ name: this.p().name, plan, confirm: this.i.t('handover.move') });
    if (choice) void this.a.run(() => api.org.moveMembership(id, { ...to, handover: choice }), this.i.t('handover.done'));
  }
  async remove(id: string) {
    const plan = await planFor(this.a, this.p().userId, id);
    if (!plan) return;
    if (this.handover.needed(plan)) {
      const choice = await this.handover.ask({ name: this.p().name, plan, confirm: this.i.t('handover.remove'), extra: this.i.t('confirm.removeRoleBody') });
      if (choice) void this.a.run(() => api.org.removeMembership(id, choice), this.i.t('handover.done'));
      return;
    }
    const ok = await this.confirm.ask({
      title: this.i.t('confirm.removeRoleTitle', { name: this.p().name }),
      body: this.i.t('confirm.removeRoleBody') + (plan.openLeads ? ' ' + this.i.t('admin.offStuck', { n: plan.openLeads }) : ''),
      confirm: this.i.t('admin.remove'),
      danger: true,
    });
    if (ok) void this.a.run(() => api.org.removeMembership(id), this.i.t('admin.saved'));
  }
  async add() {
    const role = this.role();
    const companyId = this.s.me()?.activeCompanyId;
    if (!role || !this.unit() || !companyId) return;
    const ok = await this.a.run(
      () => api.org.addMembership({ userId: this.p().userId, companyId, orgUnitId: this.unit(), role }),
      this.i.t('admin.saved'),
    );
    if (ok) {
      this.role.set('');
      this.unit.set('');
      this.adding.set(false);
    }
  }
}

@Component({
  selector: 'nv-second-company',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice, RolePlace, Select],
  template: `
    @if (others().length) {
      <section class="flex flex-col gap-3 px-5 py-4">
        <div>
          <h3 class="m-0 text-sm font-semibold">{{ i.t('admin.secondCompany') }}</h3>
          <p class="m-0 mt-0.5 text-[13px] text-ink-muted">{{ i.t('admin.secondHint') }}</p>
        </div>
        <form class="flex flex-col gap-3" (submit)="$event.preventDefault(); add()">
          <label class="field">{{ i.t('admin.company') }}
            <nv-select [placeholder]="i.t('admin.choose')" [value]="companyId()" [options]="otherOptions()" (valueChange)="pickCompany($event)" />
          </label>
          @if (otherTree.data(); as t) {
            <nv-role-place [units]="t.units" [(role)]="role" [(unit)]="unit" />
          }
          @if (a.msg(); as m) {
            <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
          }
          <button type="submit" class="btn btn-secondary self-start" [disabled]="!companyId() || !role() || !unit() || a.busy()">{{ i.t('admin.addRole') }}</button>
        </form>
      </section>
    }
  `,
})
export class SecondCompany {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  readonly p = input.required<PersonItem>();
  readonly changed = output<void>();
  private readonly companies = query(() => ['companies'], () => api.org.companies());
  protected readonly others = computed(() => (this.companies.data() ?? []).filter((c) => c.id !== this.s.me()?.activeCompanyId));
  protected readonly otherOptions = computed<SelectOption[]>(() =>
    this.others().map((c) => ({ value: c.id, label: c.name, group: c.sectorName ?? undefined })),
  );
  protected readonly companyId = signal('');
  protected readonly otherTree = query(
    () => (this.companyId() ? ['tree', this.companyId()] : null),
    () => api.org.tree(this.companyId()),
  );
  protected readonly role = signal<Role | ''>('');
  protected readonly unit = signal('');
  protected readonly a = new Action(async () => this.changed.emit());
  pickCompany(id: string) {
    this.companyId.set(id);
    this.unit.set('');
  }
  async add() {
    const role = this.role();
    if (!role || !this.unit()) return;
    const ok = await this.a.run(
      () => api.org.addMembership({ userId: this.p().userId, companyId: this.companyId(), orgUnitId: this.unit(), role }),
      this.i.t('admin.saved'),
    );
    if (ok) {
      this.role.set('');
      this.unit.set('');
    }
  }
}

@Component({
  selector: 'nv-password',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice],
  host: { class: 'flex flex-col gap-3 px-5 py-4' },
  template: `
    <div>
      <h3 class="m-0 text-sm font-semibold">{{ i.t('admin.resetPassword') }}</h3>
      <p class="m-0 mt-0.5 text-[13px] text-ink-muted">{{ i.t('admin.resetHint') }}</p>
    </div>
    <form class="flex flex-wrap items-end gap-2" (ngSubmit)="save()">
      <label class="field flex-1">{{ i.t('admin.password') }}<input class="input" name="pw" type="text" dir="ltr" autocomplete="new-password" required minlength="10" [(ngModel)]="pw" /></label>
      <button type="submit" class="btn btn-secondary" [disabled]="pw.length < 10 || a.busy()">{{ i.t('common.save') }}</button>
    </form>
    @if (a.msg(); as m) {
      <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
    }
  `,
})
export class Password {
  protected readonly i = inject(I18n);
  readonly p = input.required<PersonItem>();
  protected pw = '';
  protected readonly a = new Action();
  private readonly confirm = inject(Confirm);
  async save() {
    const ok = await this.confirm.ask({
      title: this.i.t('confirm.resetTitle', { name: this.p().name }),
      body: this.i.t('confirm.resetBody'),
      confirm: this.i.t('admin.resetPassword'),
    });
    if (!ok) return;
    if (await this.a.run(() => api.org.setPassword(this.p().userId, this.pw), this.i.t('admin.passwordSet'))) this.pw = '';
  }
}

@Component({
  selector: 'nv-login-switch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice],
  host: { class: 'flex flex-col gap-3 px-5 py-4' },
  template: `
    <div>
      <h3 class="m-0 text-sm font-semibold">{{ p().isActive ? i.t('admin.turnOff') : i.t('admin.turnOn') }}</h3>
      @if (p().isActive) {
        <p class="m-0 mt-0.5 text-[13px] text-ink-muted">{{ i.t('admin.offHint') }}</p>
      }
    </div>
    @if (p().isActive && p().openLeads > 0) {
      <nv-notice tone="warn">{{ i.t('admin.offWarn', { n: p().openLeads }) }}</nv-notice>
    }
    <button type="button" class="btn self-start" [class]="p().isActive ? 'btn-move' : 'btn-secondary'" [disabled]="a.busy()" (click)="flip()">
      {{ p().isActive ? i.t('admin.turnOff') : i.t('admin.turnOn') }}
    </button>
    @if (a.msg(); as m) {
      <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
    }
  `,
})
export class LoginSwitch {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  readonly p = input.required<PersonItem>();
  readonly changed = output<void>();
  protected readonly a = new Action(async () => this.changed.emit());
  private readonly handover = inject(Handover);
  async flip() {
    const on = this.p().isActive;
    const name = this.p().name;
    const id = this.p().userId;
    const plan = on ? await planFor(this.a, id) : null;
    if (on && !plan) return;
    if (plan && this.handover.needed(plan)) {
      const choice = await this.handover.ask({ name, plan, confirm: this.i.t('handover.off'), extra: this.i.t('admin.offHint') });
      if (choice) void this.a.run(() => api.org.setActive(id, false, choice), `${this.i.t('admin.turnedOff')} ${this.i.t('handover.done')}`);
      return;
    }
    const ok = await this.confirm.ask(
      on
        ? { title: this.i.t('confirm.turnOffTitle', { name }), body: this.i.t('admin.offHint') + (plan?.openLeads ? ' ' + this.i.t('admin.offStuck', { n: plan.openLeads }) : ''), confirm: this.i.t('admin.turnOff'), danger: true }
        : { title: this.i.t('confirm.turnOnTitle', { name }), body: this.i.t('confirm.turnOnBody'), confirm: this.i.t('admin.turnOn') },
    );
    if (!ok) return;
    void this.a.run(() => api.org.setActive(id, !on), on ? this.i.t('admin.turnedOff') : this.i.t('admin.turnedOn'));
  }
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    AdminTabs,
    Empty,
    HlmCheckbox,
    LoadMore,
    LoginSwitch,
    NewPerson,
    PageHeader,
    Password,
    PersonDetails,
    PlaceEmployee,
    Placement,
    SecondCompany,
    Side,
  ],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('nav.admin')" [subtitle]="i.t('admin.peopleSubtitle', { company: s.companyName() })">
      <button type="button" class="btn btn-primary" (click)="openId.set('new')">{{ i.t('admin.addPerson') }}</button>
    </nv-page-header>
    <nv-admin-tabs />
    <div class="grid items-start gap-6 max-xl:grid-cols-1" [class]="openId() ? 'grid-cols-[minmax(0,1fr)_400px]' : 'grid-cols-1'">
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap items-center gap-4 border-b border-line px-5 py-3">
          <input class="input w-72 max-sm:w-full" type="search" [attr.aria-label]="i.t('admin.filter')" [placeholder]="i.t('admin.filter')" [(ngModel)]="q" />
          <label class="flex cursor-pointer items-center gap-2 text-[13px] text-ink-muted"><hlm-checkbox [(ngModel)]="showOff" />{{ i.t('admin.showOff') }}</label>
        </div>
        @if (!people.data() || !tree.data()) {
          <nv-empty>{{ i.t('common.loading') }}</nv-empty>
        } @else if (!list().length) {
          <nv-empty>{{ i.t('common.noData') }}</nv-empty>
        } @else {
          <div class="overflow-x-auto">
            <table class="table-std">
              <thead>
                <tr>
                  <th>{{ i.t('manage.name') }}</th>
                  <th>{{ i.t('admin.role') }}</th>
                  <th>{{ i.t('admin.status') }}</th>
                  <th>{{ i.t('admin.lastSeen') }}</th>
                  <th class="text-end!">{{ i.t('admin.openLeads') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (p of list(); track p.userId) {
                  <tr [class]="openId() === p.userId ? 'bg-action-soft/50' : ''">
                    <td>
                      <button type="button" class="link text-start" (click)="openId.set(p.userId)">{{ p.name }}</button>
                      <span class="block text-[13px] text-ink-muted" dir="ltr">{{ p.email }}</span>
                    </td>
                    <td>
                      @if (p.isCeo && !p.roles.length) {
                        <span class="chip">{{ i.t('admin.ceoOnly') }}</span>
                      } @else if (!p.roles.length) {
                        <span class="text-[13px] text-ink-muted">{{ i.t('admin.noRoles') }}</span>
                      } @else {
                        <div class="flex flex-col gap-0.5">
                          @for (r of p.roles; track r.membershipId) {
                            <span>{{ i.t('roles.' + r.role) }}<span class="text-[13px] text-ink-muted"> · {{ path(r.orgUnitId) }}</span></span>
                          }
                        </div>
                      }
                      @if (p.otherCompanies.length) {
                        <span class="block text-[13px] text-ink-muted">{{ i.t('admin.alsoIn') }} {{ p.otherCompanies.join(i.locale === 'ar' ? '، ' : ', ') }}</span>
                      }
                    </td>
                    <td>
                      @if (!p.isActive) {
                        <span class="chip">{{ i.t('admin.off') }}</span>
                      } @else if (p.locked) {
                        <span class="chip bg-clock-soft! text-clock-ink!">{{ i.t('admin.locked') }}</span>
                      } @else {
                        <span class="chip bg-positive-soft! text-positive!">{{ i.t('admin.active') }}</span>
                      }
                    </td>
                    <td class="text-[13px] text-ink-muted">{{ p.lastLoginAt ? i.ago(p.lastLoginAt) : i.t('admin.never') }}</td>
                    <td class="text-end">{{ p.openLeads }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <nv-load-more class="border-t border-line" [shown]="list().length" [hasMore]="people.hasMore()" [loading]="people.loadingMore()" (more)="people.loadMore()" />
        }
      </section>

      @if (tree.data(); as t) {
        @if (openId() === 'new') {
          @if (s.modules().has('hr')) {
            <nv-side [heading]="i.t('admin.addPerson')" (closed)="openId.set(null)"><nv-place-employee [tree]="t" (placed)="created($event)" /></nv-side>
          } @else {
            <nv-new-person [tree]="t" (closed)="openId.set(null)" (created)="created($event)" />
          }
        } @else if (selected(); as p) {
          @for (key of [p.userId]; track key) {
            <nv-side [heading]="p.name" (closed)="openId.set(null)">
              <div class="px-5 py-3"><a class="link text-[13px] font-semibold" [routerLink]="['/people', p.userId]">{{ i.t('profile.title') }}</a></div>
              @let can = access(p);
              @if (can === 'view' || (can === 'self' && !p.isCeo)) {
                <div class="flex flex-col gap-1 px-5 py-4 text-[13px] text-ink-muted">
                  <span dir="ltr">{{ p.email }}</span>
                  @if (can === 'self') {
                    <span>{{ i.t('admin.ownLogin') }}</span>
                  } @else if (!p.isCeo) {
                    <span>{{ p.otherCompanies.length && rankOf(p) < myRank() ? i.t('admin.sharedLogin') : i.t('admin.notBelow') }}</span>
                  }
                </div>
              } @else {
                <nv-person-details [p]="p" (changed)="refresh()" />
              }
              <nv-placement [p]="p" [tree]="t" [canEdit]="can === 'manage'" (changed)="refresh()" />
              @if (s.has('CEO')) {
                <nv-second-company [p]="p" (changed)="refresh()" />
              }
              @if (can === 'manage') {
                <nv-password [p]="p" />
                <nv-login-switch [p]="p" (changed)="refresh()" />
              } @else if (can === 'self') {
                <div class="px-5 py-4 text-[13px]"><a class="link font-semibold" routerLink="/profile/password">{{ i.t('menu.password') }}</a></div>
              }
            </nv-side>
          }
        }
      }
    </div>
  `,
})
export class PeoplePage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly registry = inject(QueryRegistry);
  protected readonly q = signal('');
  protected readonly showOff = signal(false);
  private readonly qd = debounced(this.q);
  /** Search and the "show turned off" switch run on the server, a page at a time. */
  protected readonly people = pagedQuery(
    () => ['people', this.qd().trim(), this.showOff()],
    (_k, cursor) => api.org.people({ q: this.qd().trim() || undefined, active: this.showOff() ? undefined : true, cursor }),
    { idOf: (p) => p.userId },
  );
  protected readonly tree = query(() => ['tree'], () => api.org.tree());
  protected readonly openId = signal<string | 'new' | null>(null);
  protected readonly list = computed(() => this.people.data() ?? []);
  /** The open person: from the page, or fetched on its own (just created, or off the loaded pages). */
  private readonly one = query(
    () => {
      const id = this.openId();
      return id && id !== 'new' && !this.list().some((p) => p.userId === id) ? ['people', 'one', id] : null;
    },
    async (k) => (await api.org.people({ userId: String(k[2]) })).items[0] ?? null,
  );
  protected readonly selected = computed(() => {
    const id = this.openId();
    if (!id || id === 'new') return undefined;
    return this.list().find((p) => p.userId === id) ?? (this.one.data()?.userId === id ? this.one.data()! : undefined);
  });
  protected readonly myRank = computed(() => rankOf(this.s.roles(), this.s.has('CEO')));
  protected rankOf(p: PersonItem) {
    return rankOf(p.roles.map((r) => r.role), p.isCeo);
  }
  /**
   * What you may do to this person, matching the server's rules:
   * manage people strictly below you (the CEO anyone but another CEO), and a login that also works in
   * another company only as the CEO. Yourself: your details, but not your roles or your login switch.
   */
  protected access(p: PersonItem): 'manage' | 'self' | 'view' {
    if (p.userId === this.s.me()?.id) return 'self';
    if (this.s.has('CEO')) return p.isCeo ? 'view' : 'manage';
    if (p.otherCompanies.length) return 'view';
    return this.rankOf(p) < this.myRank() ? 'manage' : 'view';
  }

  protected path(id: string) {
    return unitPath(this.tree.data()?.units ?? [], id);
  }
  async refresh() {
    await Promise.all([this.people.reload(), this.one.reload()]);
    this.registry.invalidate('tree', 'targets');
  }
  async created(id: string) {
    await this.refresh();
    this.openId.set(id);
  }
}
