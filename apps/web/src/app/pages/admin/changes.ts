import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AUDIT_GROUP_KEYS, type AuditGroup, type AuditItem, type AuditValue } from '@nova/shared';
import { api, debounced, errorMessage, pagedQuery } from '../../core/api';
import { fmtDateTime, I18n } from '../../core/i18n';
import { Session } from '../../core/session';
import { LoadMore } from '../../ui/paging';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice, PageHeader } from '../../ui/ui';
import { AdminTabs } from './tabs';

/** Keeps a name in the other script from reordering the sentence around it. */
const isolate = (s: string) => `\u2068${s}\u2069`;

/** Who changed logins, roles, rules and the org chart, newest first. Nothing here can be changed. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, AdminTabs, Empty, LoadMore, Notice, PageHeader, Select],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('nav.admin')" [subtitle]="i.t('audit.subtitle', { company: s.companyName() })" />
    <nv-admin-tabs />
    <section class="panel min-w-0 overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <input class="input w-72 max-sm:w-full" type="search" maxlength="80" [attr.aria-label]="i.t('audit.search')" [placeholder]="i.t('audit.search')" [(ngModel)]="q" />
        <nv-select class="w-60 max-sm:w-full" [ariaLabel]="i.t('audit.kind')" [options]="groups" [value]="group()" (valueChange)="group.set($any($event))" />
      </div>
      @if (list.error()) {
        <nv-notice tone="error" class="m-4">{{ error() }}</nv-notice>
      }
      @if (list.data(); as rows) {
        <ul class="m-0 list-none p-0">
          @for (e of rows; track e.id) {
            <li class="border-b border-line px-5 py-3 last:border-b-0">
              <div class="font-medium">{{ words(e) }}</div>
              @for (c of e.data.changes; track c.field) {
                <div class="text-sm">
                  {{ i.t('audit.fields.' + c.field) }}: <bdi>{{ value(c.to) }}</bdi>
                  @if (c.from !== null) {
                    <span class="ms-1 text-ink-muted">({{ i.t('audit.was') }} <bdi>{{ value(c.from) }}</bdi>)</span>
                  }
                </div>
              }
              <div class="mt-0.5 text-[13px] text-ink-muted">{{ by(e) }} · <time [attr.datetime]="e.at">{{ when(e) }}</time></div>
            </li>
          } @empty {
            <nv-empty>{{ i.t(q() || group() ? 'audit.noMatch' : 'audit.none') }}</nv-empty>
          }
        </ul>
        <nv-load-more class="border-t border-line" [shown]="rows.length" [hasMore]="list.hasMore()" [loading]="list.loadingMore()" (more)="list.loadMore()" />
      } @else if (!list.error()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      }
    </section>
  `,
})
export class ChangesPage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  protected readonly q = signal('');
  protected readonly group = signal<AuditGroup | ''>('');
  private readonly search = debounced(() => this.q().trim());
  protected readonly groups: SelectOption[] = [
    { value: '', label: this.i.t('common.all') },
    ...AUDIT_GROUP_KEYS.map((g) => ({ value: g, label: this.i.t(`audit.groups.${g}`) })),
  ];
  protected readonly list = pagedQuery(
    () => ['audit', this.search(), this.group()],
    (_k, cursor) => api.audit.list({ q: this.search() || undefined, group: this.group() || undefined, cursor }),
  );
  protected readonly error = computed(() => errorMessage(this.list.error()));

  protected words(e: AuditItem): string {
    const d = e.data;
    const vars: Record<string, string> = {
      name: e.subject?.name ?? '',
      unit: d.unit ?? '',
      under: d.under ?? '',
      fromUnit: d.fromUnit ?? '',
      role: d.role ? this.i.t(`roles.${d.role}`) : '',
      fromRole: d.fromRole ? this.i.t(`roles.${d.fromRole}`) : '',
      kind: d.kind ? this.i.t(`kinds.${d.kind}`) : '',
    };
    for (const k of Object.keys(vars)) vars[k] = isolate(vars[k]);
    return this.i.t(`audit.ev.${e.type}`, vars);
  }

  protected by(e: AuditItem): string {
    return this.i.t('audit.by', { name: isolate(e.actor.name) });
  }

  protected when(e: AuditItem): string {
    return fmtDateTime(e.at, this.i.locale, true);
  }

  protected value(v: AuditValue): string {
    if (Array.isArray(v)) return v.length ? v.map((r) => this.i.t(`roles.${r}`)).join(this.i.locale === 'ar' ? '، ' : ', ') : this.i.t('audit.nobody');
    if (typeof v === 'boolean') return this.i.t(v ? 'audit.on' : 'audit.off');
    return v === null || v === '' ? this.i.t('audit.empty') : String(v);
  }
}
