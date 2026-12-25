import { translator } from '@/lib/i18n';
import { budget, fmtPhone, telLink, waLink, want } from '@/features/leads/lead-text';

const en = translator('en');

describe('lead text', () => {
  it('describes what the client wants', () => {
    expect(want(en, { propertyType: 'APARTMENT', rooms: 3, project: 'Mountain View' })).toBe(
      'Apartment, 3 rooms, \u2068Mountain View\u2069',
    );
    expect(want(en, { propertyType: null, rooms: null, project: null })).toBe('Request');
  });

  it('shows the budget as a range or one value', () => {
    expect(budget(en, { budgetMin: 4_000_000, budgetMax: 5_500_000 })).toBe('4M to 5.5M');
    expect(budget(en, { budgetMin: null, budgetMax: 750_000 })).toBe('750K');
    expect(budget(en, { budgetMin: null, budgetMax: null })).toBeNull();
  });

  it('keeps an Arabic budget range right to left, though it starts with a Latin amount', () => {
    expect(budget(translator('ar'), { budgetMin: 4_000_000, budgetMax: 5_500_000 })).toBe(
      '\u20674M إلى 5.5M\u2069',
    );
  });

  it('builds one-tap Call and WhatsApp links from the stored number', () => {
    expect(telLink('201001234567')).toBe('tel:+201001234567');
    expect(waLink('+20 100 123 4567')).toBe('https://wa.me/201001234567');
    // The API stores local numbers as typed: 010… must still reach Egypt.
    expect(telLink('01040735926')).toBe('tel:+201040735926');
    expect(waLink('01040735926')).toBe('https://wa.me/201040735926');
  });
});

describe('fmtPhone', () => {
  it('groups an Egyptian mobile the way people read it', () => {
    expect(fmtPhone('201000000004')).toBe('+20 100 000 0004');
    expect(fmtPhone('+20 101 234 5678')).toBe('+20 101 234 5678');
    expect(fmtPhone('01040735926')).toBe('+20 104 073 5926');
  });
  it('keeps any other number as + and digits', () => {
    expect(fmtPhone('971501234567')).toBe('+971501234567');
  });
});
