import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { EmployeeDetail, OwnHours } from '@nova/shared';
import { api } from '../../core/api';
import { clockOf, hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Session } from '../../core/session';
import { Flash } from '../../ui/flash';
import { Select, type SelectOption } from '../../ui/select';
import { Notice, PanelTitle } from '../../ui/ui';

type Kind = 'companyHours' | 'theirHours' | 'never';
const kindOf = (h: OwnHours): Kind => (!h.checksIn ? 'never' : h.startsAt ? 'theirHours' : 'companyHours');

/** When someone works: the company's hours, their own, or never checking in. */
@Component({
  selector: 'nv-hours-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice, PanelTitle, Select],
  host: { class: 'panel block' },
  template: `
    @let h = e().hours;
    <nv-panel-title>{{ i.t('hr.att.ownHours') }}
      @if (!editing() && !e().leftOn && (e().userId !== s.me()?.id || s.has('CEO'))) {
        <button aside type="button" class="btn btn-secondary btn-sm" (click)="open()">{{ i.t('common.edit') }}</button>
      }
    </nv-panel-title>
    @if (editing()) {
      <form class="flex flex-col gap-3 px-5 py-4" (ngSubmit)="save()">
        <nv-select [options]="kinds" [ariaLabel]="i.t('hr.att.ownHours')" [value]="kind()" (valueChange)="kind.set($any($event))" />
        @if (kind() === 'theirHours') {
          <div class="grid grid-cols-2 gap-3">
            <label class="field">{{ i.t('hr.att.starts') }}<input class="input" type="time" name="starts" required [(ngModel)]="starts" /></label>
            <label class="field">{{ i.t('hr.att.ends') }}<input class="input" type="time" name="ends" required [(ngModel)]="ends" /></label>
          </div>
        }
        <p class="m-0 text-[13px] text-ink-muted">{{ i.t(kind() === 'never' ? 'hr.att.neverHint' : 'hr.att.rulesHint') }}</p>
        @if (error()) {
          <nv-notice tone="error">{{ error() }}</nv-notice>
        }
        <div class="flex gap-2">
          <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy()">{{ i.t('common.save') }}</button>
          <button type="button" class="btn btn-ghost btn-sm" (click)="editing.set(false)">{{ i.t('common.cancel') }}</button>
        </div>
      </form>
    } @else {
      <div class="px-5 py-4">
        {{ i.t('hr.att.' + kindOf(h)) }}@if (h.checksIn && h.startsAt && h.endsAt) {: <bdi>{{ time(h.startsAt) }} – {{ time(h.endsAt) }}</bdi>}
      </div>
    }
  `,
})
export class HoursPanel {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  private readonly flash = inject(Flash);
  readonly e = input.required<EmployeeDetail>();
  readonly changed = output<void>();
  protected readonly kindOf = kindOf;
  protected readonly kinds: SelectOption[] = (['companyHours', 'theirHours', 'never'] as const).map((k) => ({ value: k, label: this.i.t(`hr.att.${k}`) }));
  protected readonly editing = signal(false);
  protected readonly kind = signal<Kind>('companyHours');
  protected readonly starts = signal('');
  protected readonly ends = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly time = (t: string) => clockOf(this.i, t);

  protected open() {
    const h = this.e().hours;
    this.kind.set(kindOf(h));
    this.starts.set(h.startsAt ?? '');
    this.ends.set(h.endsAt ?? '');
    this.error.set('');
    this.editing.set(true);
  }
  protected async save() {
    const own = this.kind() === 'theirHours';
    this.busy.set(true);
    this.error.set('');
    try {
      await api.hr.setHours(this.e().id, { checksIn: this.kind() !== 'never', startsAt: own ? this.starts() || null : null, endsAt: own ? this.ends() || null : null });
      this.flash.show(this.i.t('hr.saved'));
      this.editing.set(false);
      this.changed.emit();
    } catch (e) {
      this.error.set(hrMessage(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }
}
