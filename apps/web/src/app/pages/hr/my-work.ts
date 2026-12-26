import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { fmtEgp, type EmployeeFile } from '@nova/shared';
import { api, ApiError, query } from '../../core/api';
import { dayOf, hrMessage } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Empty, Notice, PageHeader, PanelTitle, type Msg } from '../../ui/ui';
import { AttendanceMonthPanel } from './attendance-month';
import { EmployeeFacts } from './facts';
import { FriendsPanel } from './friends-panel';
import { HeldPanel } from './held-panel';
import { LeavePanel } from './leave-panel';
import { LettersPanel } from './letters-panel';
import { PayPanel } from './pay-panel';
import { OwnInterviews } from './own-interviews';
import { Papers } from './papers';
import { ResignPanel } from './resign-panel';

/** What an employee sees of HR: their own details, salary and papers. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, AttendanceMonthPanel, Empty, EmployeeFacts, FriendsPanel, HeldPanel, LeavePanel, LettersPanel, Notice, OwnInterviews, PageHeader, PanelTitle, Papers, PayPanel, ResignPanel],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('hr.mine.title')" [subtitle]="i.t('hr.mine.subtitle')" />
    @if (q.data(); as e) {
      <nv-own-interviews />
      <nv-attendance-month />
      <div class="grid grid-cols-2 items-start gap-6 max-lg:grid-cols-1">
        <div class="flex min-w-0 flex-col gap-6"><nv-leave-panel /><nv-employee-facts [e]="e" /></div>
        <div class="flex min-w-0 flex-col gap-6">
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.salary') }}</nv-panel-title>
            <div class="flex flex-col gap-2 px-5 py-4">
              @if (e.salaryNow; as s) {
                <div class="tabular text-[28px] leading-9 font-medium"><bdi dir="ltr">{{ egp(s.salary + s.allowances) }}</bdi> <span class="ms-1.5 text-base text-ink-muted">{{ i.t('hr.perMonth') }}</span></div>
                <div class="text-[13px] text-ink-muted">{{ i.t('hr.basic') }} <bdi dir="ltr">{{ egp(s.salary) }}</bdi> · {{ i.t('hr.allowances') }} <bdi dir="ltr">{{ egp(s.allowances) }}</bdi></div>
              } @else {
                <div class="text-ink-muted">{{ i.t('hr.noSalary') }}</div>
              }
              @if (e.salaryNext; as s) {
                <div>{{ i.t('hr.nextSalary', { day: day(s.startsOn), total: egp(s.salary + s.allowances) }) }}</div>
              }
            </div>
          </section>
          <nv-pay-panel />
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.mine.keep') }}</nv-panel-title>
            @for (key of [e.id]; track key) {
              <form class="flex flex-col gap-3 px-5 py-4" (ngSubmit)="save()">
                <label class="field">{{ i.t('hr.f.address') }}<input class="input" name="address" maxlength="300" dir="auto" [(ngModel)]="f.address" /></label>
                <div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                  <label class="field">{{ i.t('hr.f.emergencyName') }}<input class="input" name="emergencyName" maxlength="120" dir="auto" [(ngModel)]="f.emergencyName" /></label>
                  <label class="field">{{ i.t('hr.f.emergencyPhone') }}<input class="input" name="emergencyPhone" type="tel" maxlength="40" dir="ltr" [(ngModel)]="f.emergencyPhone" /></label>
                </div>
                @if (msg(); as m) {
                  <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
                }
                <button type="submit" class="btn btn-secondary self-start" [disabled]="busy()">{{ i.t('common.save') }}</button>
              </form>
            }
          </section>
          <nv-papers [papers]="e.documents" />
          @if (moves.data(); as m) {
            <nv-letters-panel [items]="m.letters" (changed)="moves.reload()" />
            @if (m.property.length) {
              <nv-held-panel [items]="m.property" (changed)="moves.reload()" />
            }
            <nv-friends-panel />
            <nv-resign-panel [m]="m" (changed)="moves.reload()" />
          }
        </div>
      </div>
    } @else if (q.error(); as x) {
      <section class="panel"><nv-empty>{{ missing(x) ? i.t('hr.mine.none') : words(x) }}</nv-empty></section>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class MyWorkPage {
  protected readonly i = inject(I18n);
  protected readonly q = query(() => ['my-work'], async () => {
    const e = await api.hr.me();
    if (!this.filled) this.fill(e);
    return e;
  });
  protected readonly moves = query(() => ['my-moves'], () => api.hr.myMoves());
  protected readonly egp = fmtEgp;
  protected readonly day = (d: string) => dayOf(this.i, d);
  protected readonly words = (e: unknown) => hrMessage(this.i, e);
  protected readonly missing = (e: unknown) => e instanceof ApiError && e.status === 404;
  protected f = { address: '', emergencyName: '', emergencyPhone: '' };
  /** Filled once, so a refresh behind the page never wipes what is being typed. */
  private filled = false;
  protected readonly busy = signal(false);
  protected readonly msg = signal<Msg>(null);

  private fill(e: EmployeeFile) {
    this.f = { address: e.address ?? '', emergencyName: e.emergencyName ?? '', emergencyPhone: e.emergencyPhone ?? '' };
    this.filled = true;
  }
  protected async save() {
    this.busy.set(true);
    this.msg.set(null);
    try {
      await api.hr.updateMe(this.f);
      await this.q.reload();
      this.msg.set({ tone: 'success', text: this.i.t('hr.saved') });
    } catch (e) {
      this.msg.set({ tone: 'error', text: this.words(e) });
    } finally {
      this.busy.set(false);
    }
  }
}
