import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { EMPLOYEE_PAPERS, PAPERS_THAT_EXPIRE, type EmployeeDocument, type EmployeePaper } from '@nova/shared';
import { api } from '../../core/api';
import { dayOf, hrMessage, today } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Notice, PanelTitle } from '../../ui/ui';

/** An employee's papers. HR adds and removes them; without `employeeId` it is your own list, to open only. */
@Component({
  selector: 'nv-papers',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Icon, Notice, PanelTitle, Select],
  host: { class: 'panel block' },
  template: `
    <nv-panel-title>{{ i.t(employeeId() ? 'hr.papers' : 'hr.mine.papers') }}</nv-panel-title>
    <ul class="m-0 list-none p-0">
      @for (d of papers(); track d.id) {
        <li class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <span class="min-w-0 flex-1">
            <span class="block font-semibold">{{ i.t('hr.paper.' + d.kind) }}</span>
            <span class="block truncate text-[13px] text-ink-muted"><bdi>{{ d.fileName }}</bdi></span>
            @if (d.expiresOn; as x) {
              <span class="block text-[13px]" [class]="x < now ? 'font-semibold text-urgent' : 'text-ink-muted'">{{ i.t(x < now ? 'hr.expired' : 'hr.expiresOn', { day: day(x) }) }}</span>
            }
          </span>
          <button type="button" class="btn btn-secondary btn-sm" (click)="openPaper(d)">{{ i.t('hr.open') }}</button>
          @if (employeeId()) {
            <button type="button" class="btn btn-ghost btn-sm" [disabled]="busy()" (click)="remove(d)">{{ i.t('hr.remove') }}</button>
          }
        </li>
      } @empty {
        <li class="px-5 py-4 text-ink-muted">{{ i.t('hr.noPapers') }}</li>
      }
    </ul>
    @if (employeeId()) {
      <form class="flex flex-wrap items-end gap-3 px-5 py-4" (submit)="$event.preventDefault(); add()">
        <label class="field flex-[1_1_180px]">{{ i.t('hr.paperKind') }}<nv-select name="kind" [placeholder]="i.t('admin.choose')" [options]="kinds" [(ngModel)]="kind" /></label>
        @if (canExpire()) {
          <label class="field flex-[1_1_150px]">{{ i.t('hr.expires') }} ({{ i.t('hr.optional') }})<input class="input" name="expires" type="date" [(ngModel)]="expires" /></label>
        }
        <label class="btn btn-secondary max-w-full cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-action">
          <nv-icon [name]="file() ? 'check' : 'upload'" /><span class="truncate"><bdi>{{ file()?.name ?? i.t('hr.file') }}</bdi></span>
          <input type="file" accept="application/pdf,image/*" class="sr-only" (change)="pick($event)" />
        </label>
        <button type="submit" class="btn btn-primary" [disabled]="busy() || !kind() || !file()">{{ i.t('hr.upload') }}</button>
      </form>
    }
    @if (error()) {
      <div class="px-5 pb-4"><nv-notice tone="error">{{ error() }}</nv-notice></div>
    }
  `,
})
export class Papers {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  readonly papers = input.required<EmployeeDocument[]>();
  readonly employeeId = input<string>();
  readonly changed = output<void>();
  protected readonly now = today();
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly kinds: SelectOption[] = EMPLOYEE_PAPERS.map((k) => ({ value: k, label: this.i.t(`hr.paper.${k}`) }));
  protected readonly kind = signal<EmployeePaper | ''>('');
  protected readonly expires = signal('');
  protected readonly file = signal<File | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected canExpire() {
    const k = this.kind();
    return !!k && PAPERS_THAT_EXPIRE.includes(k);
  }
  protected pick(e: Event) {
    const box = e.target as HTMLInputElement;
    this.file.set(box.files?.[0] ?? null);
    box.value = '';
  }

  private async run(fn: () => Promise<unknown>, ok?: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
      if (!ok) return;
      this.flash.show(this.i.t(ok));
      this.changed.emit();
    } catch (e) {
      this.error.set(hrMessage(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }

  protected openPaper(d: EmployeeDocument) {
    const id = this.employeeId();
    void this.run(async () => {
      const { url } = id ? await api.hr.paperUrl(id, d.id) : await api.hr.myPaperUrl(d.id);
      window.open(url, '_blank', 'noopener');
    });
  }
  protected async add() {
    const [id, kind, file] = [this.employeeId(), this.kind(), this.file()];
    if (!id || !kind || !file) return;
    await this.run(async () => {
      await api.hr.addPaper(id, file, { kind, expiresOn: this.canExpire() ? this.expires() || null : null });
      this.kind.set('');
      this.expires.set('');
      this.file.set(null);
    }, 'hr.added');
  }
  protected async remove(d: EmployeeDocument) {
    const id = this.employeeId();
    if (id && (await this.confirm.ask({ title: this.i.t('hr.removeTitle'), body: this.i.t('hr.removeBody'), confirm: this.i.t('hr.remove'), danger: true }))) await this.run(() => api.hr.removePaper(id, d.id), 'hr.removed');
  }
}
