import { describe, expect, it } from 'vitest';
import { whatsappLink } from './whatsapp';

describe('whatsappLink', () => {
  it('opens the app on phones', () => {
    expect(whatsappLink({ phone: '0100 123 4567' }, true)).toBe('https://wa.me/201001234567');
    expect(whatsappLink({ text: 'Hi there' }, true)).toBe('https://wa.me/?text=Hi%20there');
  });
  it('opens WhatsApp Web chats on computers', () => {
    expect(whatsappLink({ phone: '0100 123 4567' }, false)).toBe('https://web.whatsapp.com/send?phone=201001234567');
    expect(whatsappLink({ text: 'Hi & bye' }, false)).toBe('https://web.whatsapp.com/send?text=Hi%20%26%20bye');
  });
});
