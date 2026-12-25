import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { ApproverState } from '@nova/shared';
import { api } from '../../core/api';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Select, type SelectOption } from '../../ui/select';
import { Notice } from '../../ui/ui';
import { Books, today } from './books';

/** Who approves payments, and passing that on. */
@Component({
  selector: 'nv-approver',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice, Select],
  host: { class: 'contents' },
  template: `
    @if (b.approver.data(); as s) {
      @if (s.canChoose) {
        <section class="panel flex max-w-xl flex-col gap-3 p-5">
          <h2 class="m-0 text-lg font-semibold">{{ i.t('fin.chooseTitle') }}</h2>
          <p class="m-0 text-ink-muted">
            @if (s.pending) {
              <strong class="font-semibold text-ink">{{ i.t('fin.choosePending', { n: s.pending }) }}</strong>
            }
            {{ i.t('fin.chooseBody') }}
          </p>
          <div class="flex flex-wrap items-end gap-2">
            <nv-select class="w-72 max-w-full" [ariaLabel]="i.t('fin.chooseTitle')" [placeholder]="i.t('admin.choose')" [options]="people()" [value]="to()" (valueChange)="to.set($event)" />
            <button type="button" class="btn btn-primary" [disabled]="!to() || busy()" (click)="choose()">{{ i.t('fin.choose') }}</button>
          </div>
          @if (error()) {
            <nv-notice tone="error">{{ error() }}</nv-notice>
          }
        </section>
      } @else if (!s.approver) {
        <nv-notice tone="warn">{{ i.t('fin.noApprover') }}</nv-notice>
      } @else {
        <section class="panel flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
          <div class="min-w-0 flex-1">
            <div class="text-[13px] text-ink-muted">{{ i.t('fin.approver') }}</div>
            <div class="font-semibold"><bdi>{{ s.approver.name }}</bdi></div>
            @if (s.handover; as h) {
              <div class="text-[13px]" [class.font-semibold]="h.active">{{ i.t('fin.standIn', { name: h.to.name, from: b.day(h.from), until: b.day(h.until) }) }}</div>
            }
          </div>
          @if (s.canHandOver && !open()) {
            @if (s.handover) {
              <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="takeBack()">{{ i.t('fin.takeBack') }}</button>
            } @else {
              <button type="button" class="btn btn-secondary" (click)="start()">{{ i.t('fin.handOver') }}</button>
            }
          }
          @if (error() && !open()) {
            <nv-notice tone="error" class="w-full">{{ error() }}</nv-notice>
          }
        </section>
        @if (open()) {
          <form class="panel flex max-w-xl flex-col gap-3 p-5" (submit)="$event.preventDefault(); handOver()">
            <h2 class="m-0 text-lg font-semibold">{{ i.t('fin.handTitle') }}</h2>
            <div class="flex flex-wrap gap-3">
              <label class="field flex-[1_1_200px]">{{ i.t('fin.handTo') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="others()" [value]="to()" (valueChange)="to.set($event)" /></label>
              <label class="field flex-[1_1_200px]">{{ i.t('fin.handHow') }}<nv-select [options]="lengths" [value]="length()" (valueChange)="length.set($event)" /></label>
            </div>
            @if (length() === 'dates') {
              <div class="flex flex-wrap gap-3">
                <label class="field w-44">{{ i.t('fin.firstDay') }}<input class="input" type="date" [min]="day0" [value]="from()" (input)="from.set(val($event))" /></label>
                <label class="field w-44">{{ i.t('fin.lastDay') }}<input class="input" type="date" [min]="from()" [value]="until()" (input)="until.set(val($event))" /></label>
              </div>
            }
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t(length() === 'dates' ? 'fin.handHint' : 'fin.foreverHint') }}</p>
            @if (error()) {
              <nv-notice tone="error">{{ error() }}</nv-notice>
            }
            <div class="flex gap-2">
              <button type="submit" class="btn btn-primary" [disabled]="busy() || !to() || (length() === 'dates' && (!from() || !until()))">{{ i.t('fin.handGo') }}</button>
              <button type="button" class="btn btn-ghost" (click)="open.set(false)">{{ i.t('common.cancel') }}</button>
            </div>
          </form>
        }
      }
    }
  `,
})
export class Approver {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  /** Two people can hold the CEO login, so the reader's own name is marked. */
  private readonly me = inject(Session).me()?.id;
  protected readonly day0 = today();
  protected readonly open = signal(false);
  protected readonly to = signal('');
  protected readonly length = signal('dates');
  protected readonly from = signal(today());
  protected readonly until = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  protected readonly people = computed<SelectOption[]>(() => (this.b.approver.data()?.candidates ?? []).map((c) => ({ value: c.id, label: c.id === this.me ? this.i.t('fin.youName', { name: c.name }) : c.name })));
  protected readonly others = computed(() => this.people().filter((p) => p.value !== this.b.approver.data()?.approver?.id));
  protected readonly lengths: SelectOption[] = [
    { value: 'dates', label: this.i.t('fin.handDates') },
    { value: 'forever', label: this.i.t('fin.handForever') },
  ];
  private readonly name = () => this.b.approver.data()?.candidates.find((c) => c.id === this.to())?.name ?? '';

  private async run(work: () => Promise<ApproverState>, done: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      this.b.approver.set(await work());
      this.open.set(false);
      this.to.set('');
      this.flash.show(done);
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected start() {
    this.to.set('');
    this.error.set('');
    this.open.set(true);
  }
  protected async choose() {
    const name = this.name();
    if (await this.confirm.ask({ title: this.i.t('fin.chooseTitle'), body: this.i.t('fin.chooseConfirm', { name }), confirm: this.i.t('fin.choose') }))
      await this.run(() => api.finance.setApprover(this.to()), this.i.t('fin.saved'));
  }
  protected async handOver() {
    const name = this.name();
    const done = this.i.t('fin.handed', { name });
    if (this.length() === 'dates') return this.run(() => api.finance.handOver({ toUserId: this.to(), from: this.from(), until: this.until() }), done);
    if (await this.confirm.ask({ title: this.i.t('fin.handTitle'), body: `${this.i.t('fin.chooseConfirm', { name })} ${this.i.t('fin.foreverHint')}`, confirm: this.i.t('fin.handGo'), danger: true }))
      await this.run(() => api.finance.setApprover(this.to()), done);
  }
  protected takeBack() {
    void this.run(() => api.finance.takeBack(), this.i.t('fin.takenBack'));
  }
}
