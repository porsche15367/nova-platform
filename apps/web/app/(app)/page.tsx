'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { homeFor, useSession } from '@/lib/session';

export default function Home() {
  const s = useSession();
  const router = useRouter();
  useEffect(() => router.replace(homeFor(s.primaryRole)), [s.primaryRole, router]);
  return null;
}
