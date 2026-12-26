import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { phoneKey } from '@nova/shared';
import { api, query } from '../../core/api';
import { stageChip } from '../../core/hiring';
import { I18n } from '../../core/i18n';
import { saver } from '../../core/run';
import { Notice, PanelTitle } from '../../ui/ui';
import { FilePick } from './file-pick';

/** Open jobs an employee can send a friend for, and how the friends they sent are doing. */
@Component({
  selector: 'nv-friends-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilePick, FormsModule, Notice, PanelTitle],
  host: { class: 'block empty:hidden' },
  template: `
    @if (q.data(); as h) {
      @if (h.jobs.length || h.friends.length) {
        <section class="panel">
          <nv-panel-title>{{ i.t('hr.hiring.jobs') }}</nv-panel-title>
          <ul class="m-0 list-none p-0">
            @for (j of h.jobs; track j.id) {
              <li class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
                <span class="min-w-0 flex-[1_1_160px]"><span class="block font-semibold"><bdi>{{ j.title }}</bdi></span>@if (j.unit) {<span class="block text-[13px] text-ink-muted"><bdi>{{ j.unit }}</bdi></span>}</span>
                @if (open() !== j.id) {
                  <button type="button" class="btn btn-secondary btn-sm" (click)="open.set(j.id)">{{ i.t('hr.hiring.friend') }}</button>
                } @else {
                  <form class="flex w-full flex-col gap-3" animate.enter="nv-enter" (ngSubmit)="send(j.id)">
                    <div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                      <label class="field">{{ i.t('hr.hiring.name') }}<input class="input" name="name" maxlength="120" dir="auto" [(ngModel)]="name" /></label>
                      <label class="field">{{ i.t('hr.hiring.phone') }}<input class="input" name="phone" type="tel" maxlength="40" dir="ltr" [(ngModel)]="phone" /></label>
                    </div>
                    <label class="field">{{ i.t('hr.hiring.friendNote') }}<input class="input" name="note" maxlength="500" dir="auto" [(ngModel)]="note" /></label>
                    <nv-file-pick [label]="i.t('hr.hiring.cv')" [(file)]="cv" />
                    <div class="flex gap-2">
                      <button type="submit" class="btn btn-primary btn-sm" [disabled]="saving.busy() || !ready()">{{ i.t('hr.hiring.friendSend') }}</button>
                      <button type="button" class="btn btn-ghost btn-sm" (click)="open.set('')">{{ i.t('common.cancel') }}</button>
                    </div>
                  </form>
                }
              </li>
            } @empty {
              <li class="border-b border-line px-5 py-4 text-ink-muted">{{ i.t('hr.hiring.noJobs') }}</li>
            }
          </ul>
          @if (saving.error(); as x) {
            <nv-notice tone="error" class="m-4">{{ x }}</nv-notice>
          }
          @if (h.friends.length) {
            <div class="px-5 pt-4 text-[13px] font-semibold text-ink-muted">{{ i.t('hr.hiring.friends') }}</div>
            <ul class="m-0 max-h-[320px] list-none overflow-y-auto p-0 pb-2">
              @for (f of h.friends; track f.id) {
                <li class="flex items-center gap-3 px-5 py-2"><span class="min-w-0 flex-1"><bdi>{{ f.name }}</bdi><span class="block text-[13px] text-ink-muted"><bdi>{{ f.title }}</bdi></span></span><span class="chip" [class]="chip(f.stage)">{{ i.t('hr.hiring.stage.' + f.stage) }}</span></li>
              }
            </ul>
          }
        </section>
      }
    }
  `,
})
export class FriendsPanel {
  protected readonly i = inject(I18n);
  protected readonly q = query(() => ['own-hiring'], () => api.hr.myHiring());
  protected readonly saving = saver();
  protected readonly chip = stageChip;
  protected readonly open = signal('');
  protected readonly name = signal('');
  protected readonly phone = signal('');
  protected readonly note = signal('');
  protected readonly cv = signal<File | null>(null);
  protected readonly ready = computed(() => this.name().trim().length > 1 && phoneKey(this.phone()).length >= 8);

  protected async send(openingId: string) {
    const b = { openingId, name: this.name().trim(), phone: this.phone().trim(), note: this.note().trim() };
    if (!(await this.saving.run(() => api.hr.sendFriend(b, this.cv()), this.i.t('hr.hiring.friendDone')))) return;
    this.open.set('');
    for (const box of [this.name, this.phone, this.note]) box.set('');
    this.cv.set(null);
    await this.q.reload();
  }
}
