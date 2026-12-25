import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { RESERVATION_MAX_DAYS, type CompanyRules, type Role } from '@nova/shared';
import { api, errorMessage, query } from '../core/api';
import { I18n } from '../core/i18n';
import { Confirm } from '../ui/confirm';
import { Session } from '../core/session';
import { HlmCheckbox } from '../ui/hlm/checkbox';
import { Select, type SelectOption } from '../ui/select';
import { Empty, Notice, PageHeader, PanelTitle, type Msg } from '../ui/ui';

const ALERT_ROLES: Array<Role | 'CEO'> = ['TEAM_LEADER', 'SALES_MANAGER', 'DIRECTOR', 'GM', 'CEO'];
const RECYCLE_ROLES: Role[] = ['TEAM_LEADER', 'SALES_MANAGER', 'DIRECTOR', 'GM'];
const STEPS = ['sameTeam', 'sameUnit', 'otherUnit'] as const;

/** Per-salesman targets that differ from the company's. */
@Component({
  selector: 'nv-personal-targets',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Empty, PanelTitle, Select],
  host: { class: 'panel block overflow-hidden' },
  template: `
    <nv-panel-title>{{ i.t('rules.personal') }}</nv-panel-title>
    @if (q.data()?.length) {
      <div class="overflow-x-auto">
        <table class="table-std">
          <thead>
            <tr>
              <th>{{ i.t('manage.name') }}</th>
              <th>{{ i.t('rules.interestedDay') }}</th>
              <th>{{ i.t('rules.meetingsWeek') }}</th>
              <th>{{ i.t('common.reason') }}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (p of q.data(); track p.id) {
              <tr>
                <td class="font-semibold">{{ p.name }}</td>
                <td>{{ p.interestedPerDay }}</td>
                <td>{{ p.meetingsPerWeek }}</td>
                <td class="text-ink-muted">{{ p.reason }}</td>
                <td><button type="button" class="btn btn-ghost" (click)="remove(p.userId)">{{ i.t('admin.remove') }}</button></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    } @else {
      <nv-empty>{{ i.t('common.noData') }}</nv-empty>
    }
    <form #form="ngForm" class="flex flex-wrap items-end gap-3 border-t border-line p-5" (ngSubmit)="add(form)">
      <label class="field">{{ i.t('common.salesman') }}
        <nv-select class="w-52" name="userId" required ngModel="" placeholder="—" [options]="salesmanOptions()" />
      </label>
      <label class="field">{{ i.t('perf.interested') }}<input class="input w-24" name="i" type="number" min="0" required ngModel /></label>
      <label class="field">{{ i.t('perf.meetings') }}<input class="input w-24" name="m" type="number" min="0" required ngModel /></label>
      <label class="field">{{ i.t('common.reason') }}<input class="input" name="reason" maxlength="200" ngModel /></label>
      <button type="submit" class="btn btn-primary" [disabled]="form.invalid">{{ i.t('common.save') }}</button>
    </form>
  `,
})
export class PersonalTargets {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  protected readonly q = query(() => ['targets'], () => api.settings.targets());
  private readonly tree = query(() => ['tree'], () => api.org.tree());
  protected readonly salesmen = computed(() => (this.tree.data()?.people ?? []).filter((p) => p.role === 'SALESMAN' && p.isActive));
  protected readonly salesmanOptions = computed<SelectOption[]>(() => this.salesmen().map((p) => ({ value: p.userId, label: p.name })));

  async remove(userId: string) {
    const name = this.salesmen().find((p) => p.userId === userId)?.name ?? '';
    const ok = await this.confirm.ask({
      title: this.i.t('confirm.removeTargetTitle', { name }),
      body: this.i.t('confirm.removeTargetBody'),
      confirm: this.i.t('admin.remove'),
      danger: true,
    });
    if (!ok) return;
    await api.settings.removeTarget(userId);
    await this.q.reload();
  }
  async add(form: NgForm) {
    const v = form.value as { userId: string; i: number; m: number; reason: string };
    await api.settings.setTarget({ userId: v.userId, interestedPerDay: Number(v.i), meetingsPerWeek: Number(v.m), reason: v.reason || null });
    form.resetForm({ userId: '' });
    await this.q.reload();
  }
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, HlmCheckbox, Notice, PageHeader, PanelTitle, PersonalTargets],
  host: { class: 'contents' },
  template: `
    @if (r(); as r) {
      <nv-page-header [title]="i.t('rules.title')" [subtitle]="i.t('rules.subtitle')">
        @if (canEdit()) {
          <button type="button" class="btn btn-primary" (click)="save()">{{ i.t('common.save') }}</button>
        }
      </nv-page-header>
      @if (msg(); as m) {
        <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
      }
      <fieldset [disabled]="!canEdit()" class="m-0 grid grid-cols-2 gap-6 border-0 p-0 max-lg:grid-cols-1">
        <section class="panel">
          <nv-panel-title>{{ i.t('rules.clock') }}</nv-panel-title>
          <div class="flex flex-col gap-4 p-5">
            <label class="field">{{ i.t('rules.clockMinutes') }}
              <input class="input w-32" type="number" min="1" max="1440" [ngModel]="r.clockMinutes" (ngModelChange)="set({ clockMinutes: +$event })" />
            </label>
            <label class="flex items-start gap-2">
              <hlm-checkbox class="mt-0.5" [checked]="r.coldCallsUseClock" (checkedChange)="set({ coldCallsUseClock: $event })" />
              <span>{{ i.t('rules.coldClock') }}<span class="block text-[13px] text-ink-muted">{{ i.t('rules.coldClockHint') }}</span></span>
            </label>
          </div>
        </section>
        <section class="panel">
          <nv-panel-title>{{ i.t('rules.who') }}</nv-panel-title>
          <div class="flex flex-col gap-2 p-5">
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t('rules.whoHint') }}</p>
            @for (role of alertRoles; track role) {
              <label class="flex items-center gap-2">
                <hlm-checkbox [checked]="r.alertRoles.includes(role)" (checkedChange)="set({ alertRoles: toggle(r.alertRoles, role) })" />
                {{ i.t('roles.' + role) }}
              </label>
            }
          </div>
          <p class="m-0 border-t border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('rules.callbackHint', { n: r.clockMinutes }) }}</p>
          <p class="m-0 border-t border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('rules.meetingHint') }}</p>
        </section>
        <section class="panel">
          <nv-panel-title>{{ i.t('rules.auto') }}</nv-panel-title>
          <div class="flex flex-col gap-3 p-5">
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t('rules.autoHint') }}</p>
            @for (k of steps; track k; let n = $index) {
              <div class="flex flex-wrap items-center gap-3">
                <span aria-hidden="true" class="grid h-7 w-7 place-items-center rounded-full bg-action-soft text-[13px] font-semibold text-action">{{ n + 1 }}</span>
                <label class="flex flex-1 items-center gap-2">
                  <hlm-checkbox [checked]="r.autoSwitch[k].enabled" (checkedChange)="step(k, { enabled: $event })" />
                  {{ i.t('rules.' + k) }}
                </label>
                <label class="flex items-center gap-2 text-[13px] text-ink-muted">
                  {{ i.t('rules.after') }}
                  <input class="input w-20" type="number" min="0" max="1440" [ngModel]="r.autoSwitch[k].afterMinutes" (ngModelChange)="step(k, { afterMinutes: +$event })" />
                </label>
                @if (k === 'sameTeam') {
                  <label class="flex items-center gap-2 text-[13px] text-ink-muted">
                    {{ i.t('rules.maxSalesmen') }}
                    <input class="input w-20" type="number" min="1" max="50" [ngModel]="r.autoSwitch.sameTeam.maxSalesmen ?? 1" (ngModelChange)="step('sameTeam', { maxSalesmen: +$event })" />
                  </label>
                }
              </div>
            }
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t('rules.maxSalesmenHint') }}</p>
          </div>
        </section>
        <section class="panel">
          <nv-panel-title>{{ i.t('rules.targets') }}</nv-panel-title>
          <div class="flex flex-col gap-4 p-5">
            <div class="flex flex-wrap gap-4">
              <label class="field">{{ i.t('rules.interestedDay') }}
                <input class="input w-28" type="number" min="0" [ngModel]="r.targets.interestedPerDay" (ngModelChange)="set({ targets: { ...r.targets, interestedPerDay: +$event } })" />
              </label>
              <label class="field">{{ i.t('rules.meetingsWeek') }}
                <input class="input w-28" type="number" min="0" [ngModel]="r.targets.meetingsPerWeek" (ngModelChange)="set({ targets: { ...r.targets, meetingsPerWeek: +$event } })" />
              </label>
            </div>
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t('rules.targetsHint') }}</p>
          </div>
        </section>
        <section class="panel">
          <nv-panel-title>{{ i.t('rules.reservations') }}</nv-panel-title>
          <div class="flex flex-col gap-2 p-5">
            <label class="field">{{ i.t('rules.reservationDays') }}
              <input class="input w-28" type="number" min="1" [max]="maxReservation" [ngModel]="r.reservationDays" (ngModelChange)="set({ reservationDays: +$event })" />
            </label>
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t('rules.reservationHint') }}</p>
          </div>
        </section>
        <section class="panel">
          <nv-panel-title>{{ i.t('rules.recycling') }}</nv-panel-title>
          <div class="flex flex-col gap-2 p-5">
            <span class="text-[13px] font-medium">{{ i.t('rules.recycleRoles') }}</span>
            @for (role of recycleRoles; track role) {
              <label class="flex items-center gap-2">
                <hlm-checkbox [checked]="r.recycleRoles.includes(role)" (checkedChange)="set({ recycleRoles: toggle(r.recycleRoles, role) })" />
                {{ i.t('roles.' + role) }}
              </label>
            }
          </div>
        </section>
      </fieldset>
      <nv-personal-targets />
    } @else {
      <nv-page-header [title]="i.t('rules.title')" [subtitle]="i.t('common.loading')" />
    }
  `,
})
export class RulesPage {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  private readonly q = query(() => ['rules'], () => api.settings.rules());
  protected readonly r = signal<CompanyRules | null>(null);
  protected readonly msg = signal<Msg>(null);
  protected readonly canEdit = computed(() => this.s.has('GM', 'CEO'));
  protected readonly maxReservation = RESERVATION_MAX_DAYS;
  protected readonly alertRoles = ALERT_ROLES;
  protected readonly recycleRoles = RECYCLE_ROLES;
  protected readonly steps = STEPS;

  constructor() {
    effect(() => {
      const d = this.q.data();
      if (d && !this.r()) this.r.set(d);
    });
  }

  protected set(patch: Partial<CompanyRules>) {
    this.r.update((r) => (r ? { ...r, ...patch } : r));
  }
  protected step(k: (typeof STEPS)[number], patch: Partial<CompanyRules['autoSwitch'][typeof k]>) {
    this.r.update((r) => (r ? { ...r, autoSwitch: { ...r.autoSwitch, [k]: { ...r.autoSwitch[k], ...patch } } } : r));
  }
  protected toggle<T>(list: T[], v: T) {
    return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  }

  async save() {
    try {
      const saved = await api.settings.updateRules(this.r()!);
      this.r.set(saved);
      this.q.set(saved);
      this.msg.set({ tone: 'success', text: this.i.t('rules.saved') });
    } catch (e) {
      this.msg.set({ tone: 'error', text: errorMessage(e) });
    }
  }
}
