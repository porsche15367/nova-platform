import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { api, errorMessage, query } from '../../core/api';
import { I18n } from '../../core/i18n';
import { Session } from '../../core/session';
import { Empty, Notice, PageHeader, PanelTitle, type Msg } from '../../ui/ui';
import { AdminTabs } from './tabs';

/** The CEO's list of group companies. A new company starts with its root unit; its GM is added from inside it. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, AdminTabs, Empty, Notice, PageHeader, PanelTitle],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('nav.admin')" [subtitle]="i.t('admin.companiesSubtitle')" />
    <nv-admin-tabs />
    <div class="grid grid-cols-[minmax(0,1fr)_400px] items-start gap-6 max-xl:grid-cols-1">
      <section class="panel overflow-hidden">
        @if (!q.data()) {
          <nv-empty>{{ i.t('common.loading') }}</nv-empty>
        } @else {
          <div class="overflow-x-auto">
            <table class="table-std">
              <thead>
                <tr>
                  <th>{{ i.t('admin.company') }}</th>
                  <th>{{ i.t('admin.sector') }}</th>
                  <th>{{ i.t('admin.slug') }}</th>
                  <th>{{ i.t('admin.modules') }}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (c of q.data(); track c.id) {
                  <tr>
                    <td class="font-semibold">{{ c.name }}</td>
                    <td class="text-ink-muted">{{ c.sectorName ?? '—' }}</td>
                    <td class="text-ink-muted" dir="ltr">{{ c.slug }}</td>
                    <td>
                      @for (m of c.modules; track m) {
                        <span class="chip me-1">{{ i.t('modules.' + m) }}</span>
                      }
                    </td>
                    <td class="text-end">
                      @if (c.id === s.me()?.activeCompanyId) {
                        <span class="text-[13px] text-ink-muted">{{ i.t('admin.current') }}</span>
                      } @else {
                        <button type="button" class="btn btn-ghost btn-sm" (click)="switchTo(c.id)">{{ i.t('admin.switchTo') }}</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>
      <section class="panel overflow-hidden">
        <nv-panel-title>{{ i.t('admin.addCompany') }}</nv-panel-title>
        <form #form="ngForm" class="flex flex-col gap-3 px-5 py-4" (ngSubmit)="add(form)">
          <label class="field">{{ i.t('manage.name') }}<input class="input" name="name" required minlength="2" ngModel /></label>
          <label class="field">
            {{ i.t('admin.slug') }}
            <input class="input" name="slug" dir="ltr" required pattern="[a-z0-9-]{2,40}" ngModel />
            <span class="font-normal text-ink-muted">{{ i.t('admin.slugHint') }}</span>
          </label>
          @if (msg(); as m) {
            <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
          }
          <button type="submit" class="btn btn-primary self-start" [disabled]="form.invalid || busy()">{{ i.t('admin.addCompany') }}</button>
        </form>
      </section>
    </div>
  `,
})
export class CompaniesPage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  protected readonly q = query(() => ['companies'], () => api.org.companies());
  protected readonly msg = signal<Msg>(null);
  protected readonly busy = signal(false);

  async add(form: NgForm) {
    const v = form.value as { name: string; slug: string };
    this.busy.set(true);
    this.msg.set(null);
    try {
      const c = await api.org.createCompany({ name: v.name.trim(), slug: v.slug.trim() });
      this.msg.set({ tone: 'success', text: this.i.t('admin.companyAdded', { name: c.name }) });
      form.resetForm();
      await this.q.reload();
    } catch (e) {
      this.msg.set({ tone: 'error', text: errorMessage(e) });
    } finally {
      this.busy.set(false);
    }
  }

  async switchTo(id: string) {
    await api.auth.switchCompany(id);
    window.location.href = '/admin/org';
  }
}
