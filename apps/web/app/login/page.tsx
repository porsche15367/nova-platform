'use client';
import { useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { switchLocale } from '@/lib/prefs';
import { Logo } from '@/components/icons';
import { Button, Field, Input, Notice } from '@/components/ui';

export default function LoginPage() {
  const { t, locale } = useT();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api.auth.login(String(f.get('email')), String(f.get('password')));
      window.location.href = '/';
    } catch (err) {
      setError(errorMessage(err) || t('login.wrong'));
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center p-4">
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface p-8">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Logo />
            <span className="text-xl font-bold">{t('app.name')}</span>
          </div>
          <button type="button" className="text-sm text-action" onClick={() => switchLocale(locale === 'en' ? 'ar' : 'en')}>
            {locale === 'en' ? t('common.arabic') : t('common.english')}
          </button>
        </div>
        <h1 className="m-0 text-2xl font-semibold">{t('login.title')}</h1>
        {error && <Notice tone="error">{error}</Notice>}
        <Field label={t('login.email')}>
          <Input name="email" type="email" autoComplete="username" required dir="ltr" />
        </Field>
        <Field label={t('login.password')}>
          <Input name="password" type="password" autoComplete="current-password" required dir="ltr" />
        </Field>
        <Button type="submit" disabled={busy}>
          {t('login.submit')}
        </Button>
      </form>
    </main>
  );
}
