import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule, type NgForm } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { ProfileItem } from '@nova/shared';
import { api, errorMessage, query } from '../core/api';
import { I18n } from '../core/i18n';
import { Session } from '../core/session';
import { Confirm } from '../ui/confirm';
import { Icon } from '../ui/icons';
import { Empty, Notice, PageHeader, PanelTitle, type Msg } from '../ui/ui';

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

/**
 * An employee's profile: who they are, how to reach them, where they sit, who they report to and who reports to them.
 * /profile is your own; /people/:id is a colleague's.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, Icon, Notice, PageHeader, PanelTitle],
  host: { class: 'contents' },
  template: `
    @if (q.error()) {
      <nv-page-header [title]="i.t('profile.title')" />
      <section class="panel"><nv-empty>{{ i.t('profile.notFound') }}</nv-empty></section>
    } @else if (q.data(); as p) {
      <section class="panel flex flex-wrap items-center gap-5 px-6 py-5" animate.enter="nv-enter">
        <span aria-hidden="true" class="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-action-soft text-2xl font-semibold text-action">{{ initialsOf(p.name) }}</span>
        <div class="min-w-0 flex-1">
          <h1 class="m-0 text-2xl leading-8 font-semibold">{{ p.name }}</h1>
          <p class="m-0 text-ink-muted">{{ headline() }}</p>
          @if (p.account && !p.account.isActive) {
            <span class="mt-1 inline-block rounded-full bg-urgent-soft px-2.5 py-0.5 text-xs font-semibold text-urgent">{{ i.t('profile.off') }}</span>
          }
        </div>
        <div class="flex flex-wrap gap-2">
          @if (p.isSelf) {
            <a routerLink="/profile/password" class="btn btn-secondary"><nv-icon name="key" />{{ i.t('profile.changePassword') }}</a>
          } @else if (canManage()) {
            <a routerLink="/admin/people" class="btn btn-secondary">{{ i.t('profile.manage') }}</a>
          }
          @if (p.isSelf && !p.isCeo && s.modules().has('hr')) {
            <a routerLink="/my-work" class="btn btn-secondary"><nv-icon name="id-card" />{{ i.t('hr.mine.title') }}</a>
          }
        </div>
      </section>

      <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-start gap-6 max-lg:grid-cols-1">
        <div class="flex flex-col gap-6">
          <section class="panel">
            <nv-panel-title>{{ i.t('profile.contact') }}</nv-panel-title>
            <dl class="m-0 flex flex-col gap-4 px-5 py-4">
              <div>
                <dt class="text-[13px] text-ink-muted">{{ i.t('profile.email') }}</dt>
                <dd class="m-0"><a class="link" dir="ltr" [href]="'mailto:' + p.email">{{ p.email }}</a></dd>
              </div>
              <div>
                <dt class="text-[13px] text-ink-muted">{{ i.t('profile.phone') }}</dt>
                @if (editingPhone()) {
                  <form class="mt-1 flex flex-wrap items-end gap-2" (ngSubmit)="savePhone(f)" #f="ngForm">
                    <input class="input min-w-0 flex-1" name="phone" dir="ltr" inputmode="tel" autocomplete="tel" [ngModel]="p.phone ?? ''" [attr.aria-label]="i.t('profile.phone')" />
                    <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy()">{{ i.t('common.save') }}</button>
                    <button type="button" class="btn btn-ghost btn-sm" (click)="editingPhone.set(false)">{{ i.t('common.cancel') }}</button>
                  </form>
                } @else {
                  <dd class="m-0 flex flex-wrap items-center gap-3">
                    @if (p.phone) {
                      <a class="link" dir="ltr" [href]="'tel:' + p.phone">{{ p.phone }}</a>
                    } @else {
                      <span class="text-ink-muted">{{ i.t('profile.noPhone') }}</span>
                    }
                    @if (p.isSelf) {
                      <button type="button" class="link text-[13px]" (click)="editingPhone.set(true)">{{ i.t('profile.editPhone') }}</button>
                    }
                  </dd>
                }
              </div>
              <div>
                <dt class="text-[13px] text-ink-muted">{{ i.t('profile.memberSince') }}</dt>
                <dd class="m-0">{{ date(p.memberSince) }}</dd>
              </div>
            </dl>
            @if (msg(); as m) {
              <div class="px-5 pb-4"><nv-notice [tone]="m.tone">{{ m.text }}</nv-notice></div>
            }
          </section>

          @if (p.account; as acc) {
            <section class="panel">
              <nv-panel-title>{{ i.t('profile.account') }}</nv-panel-title>
              <dl class="m-0 grid grid-cols-2 gap-4 px-5 py-4">
                <div>
                  <dt class="text-[13px] text-ink-muted">{{ i.t('profile.status') }}</dt>
                  <dd class="m-0 font-medium" [class.text-urgent]="!acc.isActive">{{ acc.isActive ? i.t('profile.active') : i.t('profile.off') }}</dd>
                </div>
                <div>
                  <dt class="text-[13px] text-ink-muted">{{ i.t('profile.lastSignIn') }}</dt>
                  <dd class="m-0">{{ acc.lastLoginAt ? i.dt(acc.lastLoginAt) : i.t('profile.never') }}</dd>
                </div>
                <div>
                  <dt class="text-[13px] text-ink-muted">{{ i.t('profile.language') }}</dt>
                  <dd class="m-0">{{ acc.locale === 'ar' ? 'العربية' : 'English' }}</dd>
                </div>
              </dl>
            </section>
          }
        </div>

        <div class="flex flex-col gap-6">
          <section class="panel">
            <nv-panel-title>{{ i.t('profile.work') }}</nv-panel-title>
            @if (p.isCeo && !p.placements.length) {
              <p class="m-0 px-5 py-4">{{ i.t('profile.groupCeo') }}</p>
            }
            @for (w of p.placements; track w.companyId + w.role + w.unitName) {
              <dl class="m-0 grid grid-cols-2 gap-4 border-b border-line px-5 py-4 last:border-b-0 max-sm:grid-cols-1">
                <div>
                  <dt class="text-[13px] text-ink-muted">{{ i.t('profile.role') }}</dt>
                  <dd class="m-0 font-semibold">{{ i.t('roles.' + w.role) }}</dd>
                </div>
                <div>
                  <dt class="text-[13px] text-ink-muted">{{ i.t('profile.company') }}</dt>
                  <dd class="m-0">{{ w.companyName }}</dd>
                </div>
                <div>
                  <dt class="text-[13px] text-ink-muted">{{ i.t('profile.unit') }}</dt>
                  <dd class="m-0">{{ w.unitPath.slice(1).join(' › ') || w.unitName }}</dd>
                </div>
                <div>
                  <dt class="text-[13px] text-ink-muted">{{ i.t('profile.reportsTo') }}</dt>
                  <dd class="m-0">
                    @if (w.reportsTo; as b) {
                      <a class="link" [routerLink]="['/people', b.id]">{{ b.name }}</a>
                      <span class="text-[13px] text-ink-muted"> · {{ i.t('roles.' + b.role) }}</span>
                    } @else {
                      <span class="text-ink-muted">{{ i.t('profile.nobody') }}</span>
                    }
                  </dd>
                </div>
                <div>
                  <dt class="text-[13px] text-ink-muted">{{ i.t('profile.since') }}</dt>
                  <dd class="m-0">{{ date(w.since) }}</dd>
                </div>
              </dl>
            }
          </section>

          <section class="panel">
            <nv-panel-title>{{ i.t('profile.directReports') }} @if (p.directReports.length) {<span class="text-ink-muted"> · {{ p.directReports.length }}</span>}</nv-panel-title>
            @if (p.directReports.length) {
              <ul class="m-0 grid list-none grid-cols-2 gap-1 p-2 max-sm:grid-cols-1">
                @for (r of p.directReports; track r.id) {
                  <li>
                    <a [routerLink]="['/people', r.id]" class="flex items-center gap-3 rounded-lg px-3 py-2 text-ink no-underline hover:bg-sunken">
                      <span aria-hidden="true" class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sunken text-[13px] font-semibold">{{ initialsOf(r.name) }}</span>
                      <span class="min-w-0 leading-tight">
                        <span class="block truncate font-semibold">{{ r.name }}</span>
                        <span class="block text-xs text-ink-muted">{{ i.t('roles.' + r.role) }}</span>
                      </span>
                    </a>
                  </li>
                }
              </ul>
            } @else {
              <nv-empty>{{ p.isSelf ? i.t('profile.noneMine') : i.t('profile.none') }}</nv-empty>
            }
          </section>
        </div>
      </div>
    }
  `,
})
export class ProfilePage {
  protected readonly i = inject(I18n);
  protected readonly s = inject(Session);
  /** From the route /people/:id. Empty on /profile, which shows your own. */
  readonly id = input<string>();
  protected readonly q = query(
    () => ['profile', this.id() ?? 'me'],
    () => {
      const id = this.id();
      return id && id !== this.s.me()?.id ? api.profile.get(id) : api.profile.me();
    },
  );
  protected readonly editingPhone = signal(false);
  protected readonly busy = signal(false);
  protected readonly msg = signal<Msg>(null);
  protected readonly canManage = computed(() => this.s.has('CEO', 'GM', 'ADMIN'));
  protected readonly headline = computed(() => {
    const p = this.q.data();
    if (!p) return '';
    if (p.isCeo && !p.placements.length) return this.i.t('roles.CEO');
    const here = p.placements.find((w) => w.companyId === this.s.me()?.activeCompanyId) ?? p.placements[0];
    return here ? `${this.i.t('roles.' + here.role)} · ${here.unitName}` : '';
  });
  protected initialsOf = initials;
  protected date(iso: string) {
    return new Intl.DateTimeFormat(this.i.locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
  }

  async savePhone(f: NgForm) {
    this.busy.set(true);
    this.msg.set(null);
    try {
      await api.profile.updateMe({ phone: (f.value as { phone: string }).phone || null });
      this.editingPhone.set(false);
      this.msg.set({ tone: 'success', text: this.i.t('profile.phoneSaved') });
      await this.q.reload();
    } catch (e) {
      this.msg.set({ tone: 'error', text: errorMessage(e) });
    } finally {
      this.busy.set(false);
    }
  }
}

/** Change your own password. The server checks the current one and signs your other devices out. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Notice, PageHeader],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('pw.title')" [subtitle]="i.t('pw.subtitle')" />
    <section class="panel max-w-[520px] px-6 py-5" animate.enter="nv-enter">
      <form class="flex flex-col gap-4" (ngSubmit)="save(f)" #f="ngForm">
        <label class="field">{{ i.t('pw.current') }}
          <input class="input" name="current" [type]="show() ? 'text' : 'password'" dir="ltr" autocomplete="current-password" required [(ngModel)]="current" />
        </label>
        <label class="field">{{ i.t('pw.next') }}
          <input class="input" name="next" [type]="show() ? 'text' : 'password'" dir="ltr" autocomplete="new-password" required minlength="10" [(ngModel)]="next" aria-describedby="pw-hint" />
          <span id="pw-hint" class="text-xs font-normal" [class]="next && next.length < 10 ? 'text-urgent' : 'text-ink-muted'">{{ i.t('pw.short') }}</span>
        </label>
        <label class="field">{{ i.t('pw.again') }}
          <input class="input" name="again" [type]="show() ? 'text' : 'password'" dir="ltr" autocomplete="new-password" required [(ngModel)]="again" />
          @if (again && again !== next) {
            <span class="text-xs font-normal text-urgent">{{ i.t('pw.mismatch') }}</span>
          }
        </label>
        <label class="flex items-center gap-2 text-[13px]">
          <input type="checkbox" class="h-4 w-4" [checked]="show()" (change)="show.set(!show())" />
          {{ i.t('pw.show') }}
        </label>
        @if (msg(); as m) {
          <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
        }
        <div class="flex gap-2">
          <button type="submit" class="btn btn-primary" [disabled]="!ready() || busy()">{{ i.t('pw.save') }}</button>
          <a routerLink="/profile" class="btn btn-ghost">{{ i.t('common.cancel') }}</a>
        </div>
      </form>
    </section>
  `,
})
export class PasswordPage {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  protected current = '';
  protected next = '';
  protected again = '';
  protected readonly show = signal(false);
  protected readonly busy = signal(false);
  protected readonly msg = signal<Msg>(null);
  protected ready() {
    return !!this.current && this.next.length >= 10 && this.next === this.again;
  }

  async save(f: NgForm) {
    if (!this.ready()) return;
    if (!(await this.confirm.ask({ title: this.i.t('pw.confirmTitle'), body: this.i.t('pw.confirmBody'), confirm: this.i.t('pw.save') }))) return;
    this.busy.set(true);
    this.msg.set(null);
    try {
      await api.auth.changePassword({ currentPassword: this.current, newPassword: this.next });
      f.resetForm();
      this.current = this.next = this.again = '';
      this.msg.set({ tone: 'success', text: this.i.t('pw.done') });
    } catch (e) {
      this.msg.set({ tone: 'error', text: errorMessage(e) });
    } finally {
      this.busy.set(false);
    }
  }
}
