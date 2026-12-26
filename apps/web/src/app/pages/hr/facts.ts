import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { fmtEgp, type EmployeeFile } from '@nova/shared';
import { dayOf } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { PanelTitle } from '../../ui/ui';

const GROUPS = [
  ['hr.personal', ['name', 'nameAr', 'phone', 'idNumber', 'birthDate', 'address', 'emergencyName', 'emergencyPhone']],
  ['hr.job', ['jobTitle', 'startDate', 'trialEnd', 'contractKind', 'contractEnd']],
  ['hr.money', ['insuranceNumber', 'insuredPay', 'bankName', 'bankAccount']],
] as const satisfies ReadonlyArray<readonly [string, ReadonlyArray<keyof EmployeeFile>]>;
const DAYS: ReadonlySet<string> = new Set(['birthDate', 'startDate', 'trialEnd', 'contractEnd']);
const CODES: ReadonlySet<string> = new Set(['phone', 'idNumber', 'emergencyPhone', 'insuranceNumber', 'insuredPay', 'bankAccount']);

/** The details on an employee file, to read. HR also sees which ones are empty. */
@Component({
  selector: 'nv-employee-facts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PanelTitle],
  host: { class: 'contents' },
  template: `
    @for (g of groups(); track g.title) {
      <section class="panel">
        <nv-panel-title>{{ i.t(g.title) }}</nv-panel-title>
        <dl class="m-0 grid grid-cols-2 gap-4 px-5 py-4 max-sm:grid-cols-1">
          @for (r of g.rows; track r.key) {
            <div [class.col-span-full]="r.key === 'address'">
              <dt class="text-[13px] text-ink-muted">{{ i.t('hr.f.' + r.key) }}</dt>
              <dd class="m-0 break-words"><bdi [attr.dir]="r.ltr ? 'ltr' : 'auto'">{{ r.text || '—' }}</bdi></dd>
            </div>
          }
        </dl>
      </section>
    }
  `,
})
export class EmployeeFacts {
  protected readonly i = inject(I18n);
  readonly e = input.required<EmployeeFile>();
  readonly showEmpty = input(false);
  protected readonly groups = computed(() =>
    GROUPS.map(([title, keys]) => ({
      title,
      rows: keys
        .map((key) => {
          const v = this.e()[key];
          const text = !v ? '' : typeof v === 'number' ? fmtEgp(v) : DAYS.has(key) ? dayOf(this.i, v) : key === 'contractKind' ? this.i.t(`hr.contract.${v}`) : v;
          return { key, text, ltr: CODES.has(key) };
        })
        // An open-ended contract has no end, so its row would only confuse.
        .filter((r) => r.text || (this.showEmpty() && !(r.key === 'contractEnd' && this.e().contractKind !== 'FIXED') && r.key !== 'birthDate')),
    })).filter((g) => g.rows.length),
  );
}
