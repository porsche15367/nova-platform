import { normalizePhone } from '@nova/shared';

/**
 * Phones and tablets have the WhatsApp app, which wa.me opens. On a computer wa.me only shows a landing page,
 * so there a chat opens in WhatsApp Web directly, in the session the person is already signed in with.
 */
export function isPhoneLike(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) return true;
  // iPadOS reports a Mac; Android tablets report mobile=false. A touch screen with no fine pointer has the app.
  return navigator.maxTouchPoints > 1 && !matchMedia('(any-pointer: fine)').matches;
}

/**
 * WhatsApp Web allows one active tab, so on a computer every chat opens in the same named tab instead of piling up
 * new ones. A named target needs the opener kept (noopener would open a fresh tab each time).
 */
export const WHATSAPP_WINDOW = 'nova-whatsapp';

/**
 * A link that opens a WhatsApp chat with this number, or the share picker with text and no number. Sharing without a
 * number always uses wa.me/?text=, WhatsApp's documented share link, on every device.
 */
export function whatsappLink(opts: { phone?: string; text?: string }, phoneLike = isPhoneLike()): string {
  const phone = opts.phone ? normalizePhone(opts.phone) : '';
  const text = opts.text ? encodeURIComponent(opts.text) : '';
  if (phoneLike || !phone) return `https://wa.me/${phone}${text ? `?text=${text}` : ''}`;
  return `https://web.whatsapp.com/send?phone=${phone}${text ? `&text=${text}` : ''}`;
}

/**
 * Anchor attributes for a WhatsApp chat button: one reused tab and a sign-in hint on computers, a new tab on phones.
 * Security: this is the only link in the app without rel="noopener", and only on computers, so the WhatsApp Web tab
 * can be reused (architecture accepted the reverse-tabnabbing trade-off for WhatsApp's own origin, PR 21). Keep it
 * that way: every other external link keeps noopener noreferrer.
 */
export function whatsappAnchor(phoneLike = isPhoneLike()) {
  return phoneLike
    ? { target: '_blank', rel: 'noopener noreferrer', desktop: false }
    : { target: WHATSAPP_WINDOW, rel: null, desktop: true };
}
