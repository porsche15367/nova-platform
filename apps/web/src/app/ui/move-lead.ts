import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { api, errorMessage, query, QueryRegistry } from '../core/api';
import { dayOf } from '../core/hr';
import { I18n } from '../core/i18n';
import { Confirm } from './confirm';
import { Select, type SelectOption } from './select';
import { Notice, type Msg } from './ui';

/**
 * Hand a lead to someone. Lists only people this user may hand it to, least loaded first.
 * mode "assign" routes down the chain; "move" asks for a reason; "recycle" is for closed-out leads.
 */
@Component({
  selector: 'nv-move-lead',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, NgTemplateOutlet, Notice, Select],
  template: `
    <ng-template #picker>
      <nv-select
        [class]="compact() ? 'min-w-56' : 'w-full'"
        [ariaLabel]="i.t('history.moveTo')"
        [placeholder]="mode() === 'assign' ? i.t('manage.assignTo') : i.t('history.moveTo')"
        [options]="options()"
        [(ngModel)]="to"
      />
    </ng-template>
    @if (compact()) {
      <div class="flex flex-wrap items-center gap-2">
        <ng-container *ngTemplateOutlet="picker" />
        <button type="button" class="btn btn-primary" (click)="go()" [disabled]="!to() || busy()">{{ i.t('common.send') }}</button>
        @if (msg(); as m) {
          <span role="status" class="text-[13px]" [class]="m.tone === 'error' ? 'text-urgent' : 'text-positive'">{{ m.text }}</span>
        }
      </div>
    } @else {
      <div class="flex flex-col gap-3">
        <label class="field">{{ i.t('history.moveTo') }}<ng-container *ngTemplateOutlet="picker" /></label>
        @if (mode() !== 'assign') {
          <label class="field">
            {{ i.t('common.reason') }}
            <input class="input" [(ngModel)]="reason" maxlength="500" [required]="mode() === 'move'" />
          </label>
        }
        @if (msg(); as m) {
          <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
        }
        <div>
          <button
            type="button"
            class="btn"
            [class]="mode() === 'assign' ? 'btn-primary' : 'btn-move'"
            (click)="go()"
            [disabled]="!to() || busy() || (mode() === 'move' && !reason().trim())"
          >
            {{ mode() === 'recycle' ? i.t('common.recycle') : mode() === 'assign' ? i.t('common.send') : i.t('common.moveLead') }}
          </button>
        </div>
      </div>
    }
  `,
})
export class MoveLead {
  protected readonly i = inject(I18n);
  private readonly registry = inject(QueryRegistry);
  private readonly confirm = inject(Confirm);
  readonly leadId = input.required<string>();
  readonly mode = input.required<'assign' | 'move' | 'recycle'>();
  readonly compact = input(false);
  readonly done = output<void>();
  private readonly targets = query(
    () => ['targets', this.leadId()],
    () => api.leads.targets(this.leadId()),
  );
  protected readonly list = computed(() => (this.targets.data() ?? []).filter((x) => this.mode() !== 'recycle' || x.role === 'SALESMAN'));
  protected readonly options = computed<SelectOption[]>(() =>
    this.list().map((x) => ({ value: x.id, label: `${x.name}, ${x.teamName ?? this.i.t('roles.' + x.role)} (${x.openFresh})${x.awayUntil ? ` · ${this.i.t('hr.time.away', { day: dayOf(this.i, x.awayUntil) })}` : ''}` })),
  );
  protected readonly to = signal('');
  protected readonly reason = signal('');
  protected readonly msg = signal<Msg>(null);
  protected readonly busy = signal(false);

  async go() {
    const name = this.list().find((x) => x.id === this.to())?.name ?? '';
    const title = this.i.t(this.mode() === 'recycle' ? 'confirm.recycleTitle' : this.mode() === 'move' ? 'confirm.moveTitle' : 'confirm.assignTitle', { name });
    const verb = this.mode() === 'recycle' ? this.i.t('common.recycle') : this.mode() === 'assign' ? this.i.t('common.send') : this.i.t('common.moveLead');
    if (!(await this.confirm.ask({ title, body: this.i.t('confirm.leadBody'), confirm: verb }))) return;
    this.busy.set(true);
    this.msg.set(null);
    try {
      const reason = this.reason() || undefined;
      if (this.mode() === 'recycle') await api.leads.recycle(this.leadId(), this.to(), reason);
      else await api.leads.assign(this.leadId(), this.to(), reason);
      this.msg.set({ tone: 'success', text: this.mode() === 'assign' ? this.i.t('intake.sent') : this.i.t('history.moved') });
      this.registry.invalidate('leads', 'lead', 'dashboard', 'targets', 'notifications');
      this.done.emit();
    } catch (e) {
      this.msg.set({ tone: 'error', text: errorMessage(e) });
    } finally {
      this.busy.set(false);
    }
  }
}
