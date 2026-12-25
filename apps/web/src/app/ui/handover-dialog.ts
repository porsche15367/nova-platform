import { ChangeDetectionStrategy, Component, computed, inject, Injectable, signal } from '@angular/core';
import { BrnDialogDescription, BrnDialogService, BrnDialogTitle, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { firstValueFrom } from 'rxjs';
import type { HandoverChoice, HandoverPlan } from '@nova/shared';
import { I18n } from '../core/i18n';

interface Ask {
  name: string;
  plan: HandoverPlan;
  /** The button that goes ahead, such as "Turn off login". */
  confirm: string;
  /** What else happens, such as being signed out at once. */
  extra?: string;
}
type Ctx = Ask & { close: (r?: HandoverChoice) => void };

@Component({
  selector: 'nv-handover-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BrnDialogTitle, BrnDialogDescription],
  host: { class: 'nv-dialog block w-[min(480px,calc(100vw-2rem))] rounded-[16px] border border-line bg-surface p-6 shadow-xl' },
  template: `
    <h2 brnDialogTitle class="m-0 text-lg leading-7 font-semibold">{{ i.t('handover.title', { name: c.name }) }}</h2>
    <p brnDialogDescription class="mt-2 mb-0 text-sm text-ink-muted">{{ i.t('handover.body', { n: c.plan.openLeads }) }}</p>
    <div class="mt-4 flex flex-col gap-2" role="radiogroup" [attr.aria-label]="i.t('handover.title', { name: c.name })">
      @for (o of options(); track o.value) {
        <label class="flex cursor-pointer items-start gap-3 rounded-[12px] border p-4" [class]="choice() === o.value ? 'border-action bg-action-soft' : 'border-line hover:bg-sunken'">
          <input type="radio" name="handover" class="mt-0.5 h-4 w-4 accent-[var(--action)]" [checked]="choice() === o.value" (change)="choice.set(o.value)" [attr.data-autofocus]="choice() === o.value ? '' : null" />
          <span class="min-w-0"><span class="block text-sm font-semibold">{{ o.label }}</span><span class="block text-[13px] text-ink-muted">{{ o.hint }}</span></span>
        </label>
      }
    </div>
    @if (c.extra) {
      <p class="mt-4 mb-0 text-sm text-ink-muted">{{ c.extra }}</p>
    }
    <div class="mt-6 flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-secondary" (click)="c.close()">{{ i.t('common.cancel') }}</button>
      <button type="button" class="btn btn-danger" (click)="c.close(choice())">{{ c.confirm }}</button>
    </div>
  `,
})
export class HandoverDialog {
  protected readonly i = inject(I18n);
  protected readonly c = injectBrnDialogContext<Ctx>();
  protected readonly choice = signal<HandoverChoice>(this.c.plan.manager ? 'MANAGER' : 'TEAM');
  protected readonly options = computed(() => {
    const { manager, teammates } = this.c.plan;
    const t = this.i.t;
    return [
      ...(manager ? [{ value: 'MANAGER' as const, label: t('handover.MANAGER', { name: manager.name }), hint: t('handover.managerHint') }] : []),
      ...(teammates ? [{ value: 'TEAM' as const, label: t('handover.TEAM'), hint: t('handover.teamHint', { n: teammates }) }] : []),
    ];
  });
}

/** Asks who takes someone's open leads before their login or role is taken away. Null when backed out. */
@Injectable({ providedIn: 'root' })
export class Handover {
  private readonly dialogs = inject(BrnDialogService);
  /** Leads are left, and there is someone to give them to. */
  needed = (p: HandoverPlan) => p.openLeads > 0 && (!!p.manager || p.teammates > 0);
  async ask(o: Ask): Promise<HandoverChoice | null> {
    const ref = this.dialogs.open(HandoverDialog, undefined, o, { role: 'alertdialog', backdropClass: 'nv-dialog-backdrop', autoFocus: '[data-autofocus]' });
    return ((await firstValueFrom(ref.closed$)) as HandoverChoice | undefined) ?? null;
  }
}
