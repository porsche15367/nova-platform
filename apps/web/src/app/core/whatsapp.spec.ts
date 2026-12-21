import { describe, expect, it } from 'vitest';
import { whatsappAnchor, whatsappLink } from './whatsapp';

describe('whatsappLink', () => {
  it('opens the app on phones', () => {
    expect(whatsappLink({ phone: '0100 123 4567' }, true)).toBe('https://wa.me/201001234567');
    expect(whatsappLink({ phone: '0100 123 4567', text: 'Hi' }, true)).toBe('https://wa.me/201001234567?text=Hi');
  });
  it('opens WhatsApp Web chats on computers', () => {
    expect(whatsappLink({ phone: '0100 123 4567' }, false)).toBe('https://web.whatsapp.com/send?phone=201001234567');
    expect(whatsappLink({ phone: '+20 100 123 4567', text: 'Hi & bye' }, false)).toBe('https://web.whatsapp.com/send?phone=201001234567&text=Hi%20%26%20bye');
  });
  it('shares text without a number through wa.me everywhere', () => {
    expect(whatsappLink({ text: 'Hi there' }, true)).toBe('https://wa.me/?text=Hi%20there');
    expect(whatsappLink({ text: 'Hi there' }, false)).toBe('https://wa.me/?text=Hi%20there');
  });
});

describe('whatsappAnchor', () => {
  it('reuses one named tab on computers and opens a new tab on phones', () => {
    expect(whatsappAnchor(false)).toEqual({ target: 'nova-whatsapp', rel: null, desktop: true });
    expect(whatsappAnchor(true)).toEqual({ target: '_blank', rel: 'noopener noreferrer', desktop: false });
  });
});
