import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CONTRACT_KINDS, parseEgp, type ContractKind, type EmployeeInput } from '@nova/shared';
import { hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Select, type SelectOption } from '../../ui/select';
import { Notice } from '../../ui/ui';

const FIELDS = ['name', 'nameAr', 'phone', 'idNumber', 'address', 'emergencyName', 'emergencyPhone', 'jobTitle', 'startDate', 'trialEnd', 'contractKind', 'contractEnd', 'insuranceNumber', 'bankName', 'bankAccount'] as const satisfies ReadonlyArray<keyof EmployeeInput>;

/** An employee's details, for a new file and for changing one. `save` does the sending, so its refusals show here. */
@Component({
  selector: 'nv-employee-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice, Select],
  host: { class: 'block' },
  template: `
    <form class="flex flex-col gap-6 p-5" (ngSubmit)="go()">
      <fieldset class="m-0 grid grid-cols-2 gap-4 border-0 p-0 max-sm:grid-cols-1">
        <legend class="mb-3 p-0 text-base font-semibold">{{ i.t('hr.personal') }}</legend>
        <label class="field">{{ i.t('hr.f.name') }}<input class="input" name="name" required minlength="2" maxlength="120" dir="auto" [(ngModel)]="f.name" /></label>
        <label class="field">{{ i.t('hr.f.nameAr') }}<input class="input" name="nameAr" maxlength="120" dir="auto" [(ngModel)]="f.nameAr" /></label>
        <label class="field">{{ i.t('hr.f.phone') }}<input class="input" name="phone" type="tel" maxlength="40" dir="ltr" [(ngModel)]="f.phone" /></label>
        <label class="field">{{ i.t('hr.f.idNumber') }}<input class="input" name="idNumber" maxlength="20" dir="ltr" autocomplete="off" [(ngModel)]="f.idNumber" /><span class="text-xs font-normal text-ink-muted">{{ i.t('hr.idHint') }}</span></label>
        <label class="field col-span-full">{{ i.t('hr.f.address') }}<input class="input" name="address" maxlength="300" dir="auto" [(ngModel)]="f.address" /></label>
        <label class="field">{{ i.t('hr.f.emergencyName') }}<input class="input" name="emergencyName" maxlength="120" dir="auto" [(ngModel)]="f.emergencyName" /></label>
        <label class="field">{{ i.t('hr.f.emergencyPhone') }}<input class="input" name="emergencyPhone" type="tel" maxlength="40" dir="ltr" [(ngModel)]="f.emergencyPhone" /></label>
        @if (linked()) {
          <p class="col-span-full m-0 text-[13px] text-ink-muted">{{ i.t('hr.loginShared') }}</p>
        }
      </fieldset>
      <fieldset class="m-0 grid grid-cols-2 gap-4 border-0 p-0 max-sm:grid-cols-1">
        <legend class="mb-3 p-0 text-base font-semibold">{{ i.t('hr.job') }}</legend>
        <label class="field">{{ i.t('hr.f.jobTitle') }}<input class="input" name="jobTitle" maxlength="120" dir="auto" [(ngModel)]="f.jobTitle" /></label>
        <label class="field">{{ i.t('hr.f.startDate') }}<input class="input" name="startDate" type="date" [(ngModel)]="f.startDate" /></label>
        <label class="field">{{ i.t('hr.f.contractKind') }}<nv-select name="contractKind" [placeholder]="i.t('admin.choose')" [options]="kinds" [(ngModel)]="f.contractKind" /></label>
        @if (f.contractKind === 'FIXED') {
          <label class="field">{{ i.t('hr.f.contractEnd') }}<input class="input" name="contractEnd" type="date" [min]="f.startDate" [(ngModel)]="f.contractEnd" /></label>
        }
        <label class="field">{{ i.t('hr.f.trialEnd') }}<input class="input" name="trialEnd" type="date" [min]="f.startDate" [(ngModel)]="f.trialEnd" /><span class="text-xs font-normal text-ink-muted">{{ i.t('hr.trialHint') }}</span></label>
      </fieldset>
      <fieldset class="m-0 grid grid-cols-2 gap-4 border-0 p-0 max-sm:grid-cols-1">
        <legend class="mb-3 p-0 text-base font-semibold">{{ i.t('hr.money') }}</legend>
        <label class="field">{{ i.t('hr.f.insuranceNumber') }}<input class="input" name="insuranceNumber" maxlength="20" dir="ltr" [(ngModel)]="f.insuranceNumber" /></label>
        <label class="field">{{ i.t('hr.f.insuredPay') }}<input class="input" name="insuredPay" dir="ltr" inputmode="decimal" [(ngModel)]="insured" /><span class="text-xs font-normal text-ink-muted">{{ i.t('hr.insuredHint') }}</span></label>
        <label class="field">{{ i.t('hr.f.bankName') }}<input class="input" name="bankName" maxlength="120" dir="auto" [(ngModel)]="f.bankName" /></label>
        <label class="field">{{ i.t('hr.f.bankAccount') }}<input class="input" name="bankAccount" maxlength="40" dir="ltr" [(ngModel)]="f.bankAccount" /></label>
      </fieldset>
      @if (error()) {
        <nv-notice tone="error">{{ error() }}</nv-notice>
      }
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-primary" [disabled]="busy() || f.name.trim().length < 2">{{ i.t('common.save') }}</button>
        <button type="button" class="btn btn-ghost" (click)="closed.emit()">{{ i.t('common.cancel') }}</button>
      </div>
    </form>
  `,
})
export class EmployeeForm {
  protected readonly i = inject(I18n);
  readonly value = input<EmployeeInput>();
  /** They have a login, which shares the name and phone. */
  readonly linked = input(false);
  readonly save = input.required<(b: Partial<EmployeeInput>) => Promise<unknown>>();
  readonly closed = output<void>();
  protected readonly f = Object.fromEntries(FIELDS.map((k) => [k, ''])) as Record<(typeof FIELDS)[number], string>;
  protected insured = '';
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly kinds: SelectOption[] = CONTRACT_KINDS.map((k) => ({ value: k, label: this.i.t(`hr.contract.${k}`) }));

  ngOnInit() {
    for (const k of FIELDS) this.f[k] = this.value()?.[k] ?? '';
    const insured = this.value()?.insuredPay;
    if (insured) this.insured = String(insured / 100);
  }

  protected async go() {
    const was = this.value();
    const next: EmployeeInput = {
      ...(Object.fromEntries(FIELDS.map((k) => [k, this.f[k].trim() || null])) as unknown as EmployeeInput),
      name: this.f.name.trim(),
      contractKind: (this.f.contractKind || null) as ContractKind | null,
      contractEnd: this.f.contractKind === 'FIXED' ? this.f.contractEnd || null : null,
    };
    // Only what changed is sent, so two people editing different parts don't undo each other.
    const changed = Object.fromEntries(FIELDS.filter((k) => !was || (was[k] ?? null) !== (next[k] ?? null)).map((k) => [k, next[k]])) as Partial<EmployeeInput>;
    const insuredPay = this.insured.trim() ? parseEgp(this.insured) : null;
    if (insuredPay === 0 || (this.insured.trim() && !insuredPay)) return this.error.set(this.i.t('hr.err.amount'));
    if (insuredPay !== (was?.insuredPay ?? null)) changed.insuredPay = insuredPay;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.save()(changed);
    } catch (e) {
      this.error.set(hrMessage(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }
}
