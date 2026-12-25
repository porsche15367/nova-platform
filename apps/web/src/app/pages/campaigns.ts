import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { CAMPAIGN_STATUSES, fmtDay, type CampaignItem, type CampaignStatus } from '@nova/shared';
import { api, debounced, pagedQuery } from '../core/api';
import { fmtNumber, I18n } from '../core/i18n';
import { CampaignDialog, campaignError } from '../ui/campaign-dialog';
import { Confirm } from '../ui/confirm';
import { Flash } from '../ui/flash';
import { LoadMore } from '../ui/paging';
import { Select, type SelectOption } from '../ui/select';
import { Empty, Notice, PageHeader } from '../ui/ui';

/** The company's marketing campaigns. A campaign with leads is closed, never deleted, so its numbers stay. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CampaignDialog, Empty, FormsModule, LoadMore, Notice, PageHeader, RouterLink, Select],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('campaigns.title')" [subtitle]="i.t('campaigns.subtitle')">
      <button type="button" class="btn btn-primary" (click)="editing.set({ item: null })">{{ i.t('campaigns.add') }}</button>
    </nv-page-header>
    <div class="flex flex-wrap items-end gap-3">
      <input class="input w-64 max-sm:w-full" type="search" [placeholder]="i.t('campaigns.search')" [attr.aria-label]="i.t('campaigns.search')" [(ngModel)]="q" />
      <nv-select class="w-48 max-sm:w-full" [ariaLabel]="i.t('common.status')" [options]="statusOptions" [(ngModel)]="status" />
    </div>
    @if (error()) {
      <nv-notice tone="error">{{ error() }}</nv-notice>
    }
    <section class="panel overflow-hidden">
      @if (list.error() && !list.data()) {
        <nv-empty>{{ i.t('common.error') }}</nv-empty>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!list.data()!.length) {
        <nv-empty>{{ i.t(filtered() ? 'campaigns.noMatch' : 'campaigns.empty') }}</nv-empty>
      } @else {
        <div class="relative overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('campaigns.name') }}</th>
                <th>{{ i.t('campaigns.channel') }}</th>
                <th>{{ i.t('campaigns.period') }}</th>
                <th>{{ i.t('campaigns.budget') }}</th>
                <th>{{ i.t('campaigns.leads') }}</th>
                <th>{{ i.t('common.status') }}</th>
                <th><span class="sr-only">{{ i.t('leads.actionsCol') }}</span></th>
              </tr>
            </thead>
            <tbody>
              @for (c of list.data(); track c.id) {
                <tr>
                  <td class="min-w-52">
                    <span class="font-semibold"><bdi>{{ c.name }}</bdi></span>
                    @if (c.project) {
                      <span class="block text-[13px] text-ink-muted"><bdi>{{ c.project.name }}</bdi></span>
                    }
                  </td>
                  <td>{{ i.t('sources.' + c.channel) }}</td>
                  <td class="text-[13px] whitespace-nowrap">{{ period(c) }}</td>
                  <td>{{ c.budget ? num(c.budget) : '—' }}</td>
                  <td>
                    @if (c.leads) {
                      <a class="link" routerLink="/all-leads" [queryParams]="{ campaign: c.id }">{{ num(c.leads) }}</a>
                    } @else {
                      0
                    }
                  </td>
                  <td><span class="chip" [class]="c.status === 'ACTIVE' ? 'bg-positive-soft! text-positive!' : ''">{{ i.t('campaigns.status.' + c.status) }}</span></td>
                  <td class="w-px whitespace-nowrap">
                    <div class="flex justify-end gap-1">
                      <button type="button" class="btn btn-ghost btn-sm" [attr.aria-label]="i.t('campaigns.edit') + ': ' + c.name" (click)="editing.set({ item: c })">{{ i.t('common.edit') }}</button>
                      <button type="button" class="btn btn-ghost btn-sm" [disabled]="busy()" [attr.aria-label]="i.t(c.status === 'ACTIVE' ? 'campaigns.close' : 'campaigns.reopen') + ': ' + c.name" (click)="flip(c)">{{ i.t(c.status === 'ACTIVE' ? 'common.close' : 'common.open') }}</button>
                      @if (!c.leads) {
                        <button type="button" class="btn btn-ghost btn-sm text-urgent! hover:bg-urgent-soft!" [disabled]="busy()" [attr.aria-label]="i.t('common.delete') + ': ' + c.name" (click)="remove(c)">{{ i.t('common.delete') }}</button>
                      }
                    </div>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <nv-load-more class="border-t border-line" [shown]="list.data()!.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      }
    </section>
    @if (editing(); as e) {
      <nv-campaign-dialog [item]="e.item" (saved)="saved($event)" (closed)="editing.set(null)" />
    }
  `,
})
export class CampaignsPage {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  protected readonly num = fmtNumber;
  protected readonly q = signal('');
  protected readonly status = signal<CampaignStatus | ''>('');
  private readonly qd = debounced(this.q);
  protected readonly filtered = computed(() => !!this.qd().trim() || !!this.status());
  protected readonly statusOptions: SelectOption[] = [
    { value: '', label: `${this.i.t('common.status')}: ${this.i.t('common.all')}` },
    ...CAMPAIGN_STATUSES.map((s) => ({ value: s, label: this.i.t('campaigns.status.' + s) })),
  ];
  protected readonly list = pagedQuery(
    () => ['campaigns', 'list', this.qd().trim(), this.status()],
    (_k, cursor) => api.campaigns.list({ q: this.qd().trim() || undefined, status: this.status() || undefined, cursor }),
  );
  protected readonly editing = signal<{ item: CampaignItem | null } | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected period(c: CampaignItem) {
    const day = (d: string) => fmtDay(d, this.i.locale);
    return c.endsOn ? `${day(c.startsOn)} – ${day(c.endsOn)}` : this.i.t('campaigns.from', { day: day(c.startsOn) });
  }
  protected saved(c: CampaignItem) {
    this.editing.set(null);
    this.flash.show(this.i.t('campaigns.saved', { name: c.name }));
  }
  protected async flip(c: CampaignItem) {
    const closing = c.status === 'ACTIVE';
    if (closing) {
      const ok = await this.confirm.ask({ title: this.i.t('campaigns.closeTitle', { name: c.name }), body: this.i.t('campaigns.closeBody'), confirm: this.i.t('campaigns.close') });
      if (!ok) return;
    }
    await this.run(() => api.campaigns.update(c.id, { status: closing ? 'CLOSED' : 'ACTIVE' }), this.i.t(closing ? 'campaigns.closed' : 'campaigns.reopened', { name: c.name }));
  }
  protected async remove(c: CampaignItem) {
    const ok = await this.confirm.ask({ title: this.i.t('confirm.deleteTitle', { name: c.name }), body: this.i.t('confirm.deleteBody'), confirm: this.i.t('common.delete'), danger: true });
    if (ok) await this.run(() => api.campaigns.remove(c.id), this.i.t('campaigns.deleted', { name: c.name }));
  }
  private async run(fn: () => Promise<unknown>, done: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
      await this.list.reload();
      this.flash.show(done);
    } catch (e) {
      this.error.set(campaignError(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }
}
