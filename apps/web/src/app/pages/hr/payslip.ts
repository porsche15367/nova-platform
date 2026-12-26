import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { fmtEgp, type PayLine, type Payslip } from '@nova/shared';
import { lineCount, lineNote } from '../../core/payroll';
import { I18n } from '../../core/i18n';

/** What a payslip adds up from, line by line. */
@Component({
  selector: 'nv-payslip-lines',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <ul class="m-0 list-none p-0">
      @for (l of slip().lines; track $index) {
        <li class="flex items-baseline gap-4 py-1.5">
          <span class="min-w-0 flex-1">
            {{ i.t('hr.payroll.line.' + l.kind) }}
            @if (count(l) || note(l)) {
              <span class="block text-[13px] text-ink-muted">{{ count(l) }}@if (count(l) && note(l)) { · }<bdi>{{ note(l) }}</bdi></span>
            }
          </span>
          @if (l.ref && removable()?.(l)) {
            <button type="button" class="link text-[13px]" (click)="remove()?.(l.ref)">{{ i.t('hr.payroll.remove') }}</button>
          }
          <bdi dir="ltr" class="tabular" [class.text-urgent]="l.amount < 0">{{ egp(l.amount) }}</bdi>
        </li>
      }
    </ul>
    <div class="flex items-baseline gap-4 border-t border-line pt-2 font-semibold">
      <span class="flex-1">{{ i.t('hr.payroll.net') }}</span><bdi dir="ltr" class="tabular">{{ egp(slip().net) }}</bdi>
    </div>
  `,
})
export class PayslipLines {
  protected readonly i = inject(I18n);
  readonly slip = input.required<Pick<Payslip, 'lines' | 'net'>>();
  /** Which lines can be taken off again, while the payroll is a draft. */
  readonly removable = input<(l: PayLine) => boolean>();
  readonly remove = input<(ref: string) => void>();
  protected readonly egp = fmtEgp;
  protected readonly note = (l: PayLine) => lineNote(this.i, l);
  protected readonly count = (l: PayLine) => lineCount(this.i, l);
}
