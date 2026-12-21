import { normalizePhone } from '@nova/shared';

/**
 * Phones (and tablets) have the WhatsApp app, which wa.me opens. On a computer wa.me only shows a landing page,
 * so there we open WhatsApp Web's chat directly: it uses the session the person is already signed in with.
 */
export function isPhoneLike(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile != null) return nav.userAgentData.mobile;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
}

/** A link that opens a WhatsApp chat with this number (and optional text), or the share picker when no number. */
export function whatsappLink(opts: { phone?: string; text?: string }, phoneLike = isPhoneLike()): string {
  const phone = opts.phone ? normalizePhone(opts.phone) : '';
  const text = opts.text ? encodeURIComponent(opts.text) : '';
  if (phoneLike) return `https://wa.me/${phone}${text ? `?text=${text}` : ''}`;
  const q = [phone && `phone=${phone}`, text && `text=${text}`].filter(Boolean).join('&');
  return `https://web.whatsapp.com/send${q ? `?${q}` : ''}`;
}
