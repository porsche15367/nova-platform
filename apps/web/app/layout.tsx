import type { Metadata } from 'next';
import { Readex_Pro } from 'next/font/google';
import { cookies } from 'next/headers';
import { Providers } from './providers';
import './globals.css';

// One family for Arabic and Latin.
const readex = Readex_Pro({ subsets: ['arabic', 'latin'], weight: ['400', '500', '600', '700'], variable: '--font-readex' });

export const metadata: Metadata = { title: 'Nova', description: 'Nova brokerage' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const c = await cookies();
  const locale = c.get('nova_locale')?.value === 'ar' ? 'ar' : 'en';
  const theme = c.get('nova_theme')?.value === 'dark' ? 'dark' : 'light';
  return (
    <html lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} className={`${readex.variable} ${theme === 'dark' ? 'dark' : ''}`}>
      <body className="font-sans antialiased">
        <Providers locale={locale}>{children}</Providers>
      </body>
    </html>
  );
}
