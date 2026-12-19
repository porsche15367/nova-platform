import { cookies } from 'next/headers';
import { SessionProvider } from '@/lib/session';
import { Shell } from '@/components/shell';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get('nova_theme')?.value === 'dark' ? 'dark' : 'light';
  return (
    <SessionProvider>
      <Shell theme={theme}>{children}</Shell>
    </SessionProvider>
  );
}
