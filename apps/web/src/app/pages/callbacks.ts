import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { api, pagedQuery } from '../core/api';
import { LoadMore } from '../ui/paging';
import { I18n } from '../core/i18n';
import { LeadText, nowSignal } from '../ui/lead-bits';
import { Empty, PageHeader } from '../ui/ui';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, LoadMore, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('callbacks.title')" [subtitle]="i.t('callbacks.subtitle')" />
    <section class="panel overflow-hidden">
      @if (!q.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else if (!q.data()!.length) {
        <nv-empty>{{ i.t('callbacks.empty') }}</nv-empty>
      } @else {
        <div class="relative overflow-x-auto">
          <table class="table-std">
            <thead>
              <tr>
                <th>{{ i.t('callbacks.due') }}</th>
                <th>{{ i.t('common.client') }}</th>
                <th>{{ i.t('common.request') }}</th>
                <th>{{ i.t('common.phone') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (l of q.data(); track l.id) {
                @let late = isLate(l.callbackAt);
                <tr>
                  <td>
                    <span class="rounded-[4px] px-2 py-0.5 text-xs font-semibold" [class]="late ? 'bg-urgent text-urgent-ink' : 'bg-clock-soft text-clock-ink'">
                      {{ late ? i.t('callbacks.overdue') + ' · ' : '' }}{{ i.dt(l.callbackAt) }}
                    </span>
                  </td>
                  <td class="font-semibold"><a routerLink="/leads" [queryParams]="{ lead: l.id }" class="text-ink">{{ l.client.name }}</a></td>
                  <td class="text-ink-muted">{{ txt.want(l) }}</td>
                  <td><a [href]="'tel:' + l.client.phone.replaceAll(' ', '')" dir="ltr" class="text-action">{{ l.client.phone }}</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <nv-load-more class="border-t border-line" [shown]="q.data()!.length" [hasMore]="q.hasMore()" [loading]="q.loadingMore()" (more)="q.loadMore()" />
      }
    </section>
  `,
})
export class CallbacksPage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  private readonly now = nowSignal();
  protected readonly q = pagedQuery(() => ['leads', 'callbacks'], (_k, cursor) => api.leads.list({ view: 'callbacks', cursor }));
  protected isLate(at: string | null) {
    return !!at && new Date(at).getTime() < this.now();
  }
}
