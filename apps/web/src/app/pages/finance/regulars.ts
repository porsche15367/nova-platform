import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtEgp, type RegularItem } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';

/** What the company pays again and again, the next one first. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, Notice],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/payments" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">{{ i.t('fin.reg.title') }}</h2>
      @if (b.canWrite()) {
        <a class="btn btn-primary ms-auto" routerLink="/accounting/payments/regular/new">{{ i.t('fin.reg.add') }}</a>
      }
    </div>
    <p class="m-0 text-ink-muted">{{ i.t('fin.reg.hint') }}</p>
    @if (error()) {
      <nv-notice tone="error">{{ error() }}</nv-notice>
    }
    <section class="panel min-w-0 overflow-hidden">
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (r of list.data(); track r.id) {
            <li class="flex flex-col gap-2 border-b border-line px-5 py-3 last:border-b-0">
              <div class="flex flex-wrap items-start gap-x-6 gap-y-1">
                <span class="min-w-0 flex-[1_1_240px]">
                  <span class="block font-semibold"><bdi>{{ r.payee }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted"><bdi>{{ r.memo }}</bdi></span>
                  @if (r.last; as l) {
                    <a class="link text-[13px]" [routerLink]="['/accounting/payments', l.id]">{{ i.t('fin.reg.last', { n: l.number, day: b.day(l.due) }) }}</a>
                    <span class="text-[13px] text-ink-muted"> · {{ i.t('fin.payStatus.' + l.status) }}</span>
                  }
                </span>
                <span class="flex flex-col items-end gap-1 max-sm:items-start">
                  <span class="tabular font-semibold"><bdi dir="ltr">{{ egp(r.amount) }}</bdi></span>
                  <span class="text-[13px] text-ink-muted">{{ i.t('fin.reg.everyN.' + r.every) }}</span>
                  @if (r.active) {
                    <span class="text-[13px]" [class]="r.late ? 'font-medium text-urgent' : r.due ? 'font-medium text-clock-ink' : 'text-ink-muted'">{{ i.t(r.late ? 'fin.reg.late' : 'fin.reg.nextOn', { day: b.day(r.nextDue) }) }}</span>
                  } @else {
                    <span class="chip">{{ i.t('fin.reg.stopped') }}</span>
                  }
                </span>
              </div>
              @if (b.canWrite()) {
                <div class="flex flex-wrap gap-2">
                  @if (r.active) {
                    <a class="btn btn-sm" [class]="r.due ? 'btn-primary' : 'btn-secondary'" routerLink="/accounting/payments/new" [queryParams]="{ regular: r.id }">{{ i.t('fin.reg.prepare') }}</a>
                    <button type="button" class="btn btn-sm btn-ghost" [disabled]="busy()" (click)="skip(r)">{{ i.t('fin.reg.skip') }}</button>
                    <a class="btn btn-sm btn-ghost" [routerLink]="['/accounting/payments/regular', r.id]">{{ i.t('common.edit') }}</a>
                    <button type="button" class="btn btn-sm btn-ghost" [disabled]="busy()" (click)="stop(r)">{{ i.t('fin.reg.stop') }}</button>
                  } @else {
                    <button type="button" class="btn btn-sm btn-secondary" [disabled]="busy()" (click)="start(r)">{{ i.t('fin.reg.start') }}</button>
                  }
                </div>
              }
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('fin.reg.none') }}</nv-empty></li>
          }
        </ul>
      }
    </section>
  `,
})
export class RegularsPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly egp = fmtEgp;
  protected readonly list = query(() => ['fin-regulars'], () => api.finance.regulars());
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  private async run(work: () => Promise<string>) {
    this.busy.set(true);
    this.error.set('');
    try {
      this.flash.show(await work());
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.registry.invalidate('fin-regulars', 'fin-history');
      this.busy.set(false);
    }
  }

  protected async skip(r: RegularItem) {
    const ok = await this.confirm.ask({ title: this.i.t('fin.reg.skipTitle', { day: this.b.day(r.nextDue) }), body: this.i.t('fin.reg.skipBody', { payee: r.payee }), confirm: this.i.t('fin.reg.skip'), cancel: this.i.t('common.cancel') });
    if (ok) await this.run(async () => this.i.t('fin.reg.skipped', { day: this.b.day((await api.finance.skipRegular(r.id, r.nextDue)).nextDue) }));
  }
  protected async stop(r: RegularItem) {
    const ok = await this.confirm.ask({ title: this.i.t('fin.reg.stopTitle', { payee: r.payee }), body: this.i.t('fin.reg.stopBody'), confirm: this.i.t('fin.reg.stop'), cancel: this.i.t('common.cancel'), danger: true });
    if (ok) await this.run(async () => (await api.finance.setRegularActive(r.id, false), this.i.t('fin.reg.stopped')));
  }
  protected start(r: RegularItem) {
    void this.run(async () => (await api.finance.setRegularActive(r.id, true), this.i.t('fin.reg.saved')));
  }
}
