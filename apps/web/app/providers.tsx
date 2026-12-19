'use client';
import { I18nProvider, type Locale } from '@/lib/i18n';

export function Providers({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  return <I18nProvider locale={locale}>{children}</I18nProvider>;
}
