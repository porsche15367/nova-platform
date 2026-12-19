import { api } from './api';

/** Language and theme live in cookies so the page opens in the right direction and colours. */
function setCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
}

export async function switchLocale(next: 'en' | 'ar') {
  setCookie('nova_locale', next);
  await api.auth.preferences({ locale: next }).catch(() => undefined);
  window.location.reload();
}

export async function switchTheme(next: 'light' | 'dark') {
  setCookie('nova_theme', next);
  // Fade between light and dark instead of snapping, where the browser can.
  const apply = () => document.documentElement.classList.toggle('dark', next === 'dark');
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (doc.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) doc.startViewTransition(apply);
  else apply();
  await api.auth.preferences({ theme: next }).catch(() => undefined);
}
