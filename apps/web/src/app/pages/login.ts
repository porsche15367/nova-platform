import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { api, errorMessage } from '../core/api';
import { I18n } from '../core/i18n';
import { switchLocale } from '../core/prefs';
import { Logo } from '../ui/icons';
import { Notice } from '../ui/ui';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Logo, Notice],
  template: `
    <main class="grid min-h-screen place-items-center p-4">
      <form (ngSubmit)="submit()" class="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface p-8">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <nv-logo />
            <span class="text-xl font-bold">{{ i.t('app.name') }}</span>
          </div>
          <button type="button" class="cursor-pointer border-0 bg-transparent text-sm text-action" (click)="toggle()">
            {{ i.locale === 'en' ? i.t('common.arabic') : i.t('common.english') }}
          </button>
        </div>
        <h1 class="m-0 text-2xl font-semibold">{{ i.t('login.title') }}</h1>
        @if (error()) {
          <nv-notice tone="error">{{ error() }}</nv-notice>
        }
        <label class="field">{{ i.t('login.email') }}<input class="input" name="email" type="email" autocomplete="username" required dir="ltr" [(ngModel)]="email" /></label>
        <label class="field">{{ i.t('login.password') }}<input class="input" name="password" type="password" autocomplete="current-password" required dir="ltr" [(ngModel)]="password" /></label>
        <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('login.submit') }}</button>
      </form>
    </main>
  `,
})
export default class LoginPage {
  protected readonly i = inject(I18n);
  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);

  toggle() {
    void switchLocale(this.i.locale === 'en' ? 'ar' : 'en');
  }

  async submit() {
    this.busy.set(true);
    this.error.set(null);
    try {
      await api.auth.login(this.email(), this.password());
      // A full load starts the signed-in app with fresh state, the same as the Next version did.
      window.location.href = '/';
    } catch (e) {
      this.error.set(errorMessage(e) || this.i.t('login.wrong'));
      this.busy.set(false);
    }
  }
}
