import { ChangeDetectionStrategy, Component, inject, input, signal, viewChild } from '@angular/core';
import { planSummary, type PaymentPlanItem, type PlanStep } from '@nova/shared';
import { api, query } from '../core/api';
import { I18n } from '../core/i18n';
import { Flash } from './flash';
import { planError } from './plan-bits';
import { PlanSteps } from './plan-steps';
import { Notice } from './ui';

/** The payment plans a project offers. Everyone reads them; Operations and management add, change and turn them off. */
@Component({
  selector: 'nv-project-plans',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice, PlanSteps],
  host: { class: 'block border-b border-line px-5 py-3' },
  template: `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="m-0 text-[13px] font-semibold">{{ i.t('plans.ofProject') }}</h3>
      @if (canEdit() && !editing()) {
        <button type="button" class="link text-[13px]" (click)="start(null)">+ {{ i.t('plans.add') }}</button>
      }
    </div>
    @if (q.error() && !q.data()) {
      <nv-notice tone="error">{{ err(q.error()) }}</nv-notice>
    } @else if (q.data(); as list) {
      <ul class="m-0 flex list-none flex-col p-0">
        @for (p of list; track p.id) {
          <li class="flex items-start gap-3 py-1.5" [class.opacity-60]="!p.active">
            <span class="min-w-0 flex-1">
              <span class="font-medium"><bdi>{{ p.name }}</bdi></span>
              @if (!p.active) {
                <span class="chip ms-2">{{ i.t('plans.off') }}</span>
              }
              <span class="block text-[13px] text-ink-muted">{{ summary(i, p.steps) }}</span>
            </span>
            @if (canEdit()) {
              <button type="button" class="btn btn-ghost btn-sm" [attr.aria-label]="i.t('plans.edit') + ': ' + p.name" (click)="start(p)">{{ i.t('common.edit') }}</button>
            }
          </li>
        } @empty {
          <li class="py-1 text-[13px] text-ink-muted">{{ i.t('plans.none') }}</li>
        }
      </ul>
    }
    @if (editing(); as e) {
      <form class="mt-2 flex max-w-2xl flex-col gap-3 rounded-lg border border-line p-4" (submit)="$event.preventDefault(); save(e.item)">
        <h4 class="m-0 font-semibold">{{ i.t(e.item ? 'plans.edit' : 'plans.add') }}</h4>
        <label class="field">{{ i.t('plans.name') }}<input class="input" maxlength="120" [placeholder]="i.t('plans.namePlaceholder')" [value]="name()" (input)="name.set(val($event))" /></label>
        <nv-plan-steps [initial]="e.steps" />
        @if (e.item) {
          <label class="flex min-h-11 cursor-pointer items-center gap-3"><input type="checkbox" class="h-5 w-5 accent-action" [checked]="active()" (change)="active.set(!active())" />{{ i.t('plans.offered') }}</label>
          <p class="m-0 text-[13px] text-ink-muted">{{ i.t('plans.newOnly') }}</p>
        }
        @if (error()) {
          <nv-notice tone="error">{{ error() }}</nv-notice>
        }
        <div class="flex gap-2">
          <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('common.save') }}</button>
          <button type="button" class="btn btn-ghost" (click)="editing.set(null)">{{ i.t('common.cancel') }}</button>
        </div>
      </form>
    }
  `,
})
export class ProjectPlans {
  protected readonly i = inject(I18n);
  private readonly flash = inject(Flash);
  readonly projectId = input.required<string>();
  readonly canEdit = input(false);
  protected readonly q = query(() => ['project-plans', this.projectId()], (k) => api.plans.forProject(String(k[1])));
  protected readonly summary = planSummary;
  protected readonly editing = signal<{ item: PaymentPlanItem | null; steps: PlanStep[] } | null>(null);
  protected readonly name = signal('');
  protected readonly active = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private readonly steps = viewChild(PlanSteps);
  protected val = (e: Event) => (e.target as HTMLInputElement).value;
  protected err = (e: unknown) => planError(this.i, e);

  protected start(item: PaymentPlanItem | null) {
    this.name.set(item?.name ?? '');
    this.active.set(item?.active ?? true);
    this.error.set('');
    this.editing.set({ item, steps: item?.steps ?? [] });
  }

  protected async save(item: PaymentPlanItem | null) {
    const name = this.name().trim();
    if (name.length < 2) return this.error.set(this.i.t('plans.err.name'));
    const r = this.steps()!.read();
    if ('error' in r) return this.error.set(this.i.t(`plans.err.${r.error}`));
    this.busy.set(true);
    this.error.set('');
    try {
      const body = { name, active: this.active(), steps: r.steps };
      await (item ? api.plans.update(item.id, body) : api.plans.create(this.projectId(), body));
      await this.q.reload();
      this.editing.set(null);
      this.flash.show(this.i.t('inv.saved'));
    } catch (e) {
      this.error.set(planError(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }
}
