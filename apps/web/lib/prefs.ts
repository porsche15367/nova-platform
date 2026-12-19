'use client';
import { api } from './api';

/** Language and theme live in cookies so the server renders the right direction and colours first time. */
export function setCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
}

export async function switchLocale(next: 'en' | 'ar') {
  setCookie('nova_locale', next);
  await api.auth.preferences({ locale: next }).catch(() => undefined);
  window.location.reload();
}

export async function switchTheme(next: 'light' | 'dark') {
  setCookie('nova_theme', next);
  document.documentElement.classList.toggle('dark', next === 'dark');
  await api.auth.preferences({ theme: next }).catch(() => undefined);
}
