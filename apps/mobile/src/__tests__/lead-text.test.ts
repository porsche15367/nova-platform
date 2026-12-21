import { translator } from '@/lib/i18n';
import { budget, telLink, waLink, want } from '@/features/leads/lead-text';

const en = translator('en');

describe('lead text', () => {
  it('describes what the client wants', () => {
    expect(want(en, { propertyType: 'APARTMENT', rooms: 3, project: 'Mountain View' })).toBe(
      'Apartment, 3 rooms, Mountain View',
    );
    expect(want(en, { propertyType: null, rooms: null, project: null })).toBe('Request');
  });

  it('shows the budget as a range or one value', () => {
    expect(budget(en, { budgetMin: 4_000_000, budgetMax: 5_500_000 })).toBe('4M to 5.5M');
    expect(budget(en, { budgetMin: null, budgetMax: 750_000 })).toBe('750K');
    expect(budget(en, { budgetMin: null, budgetMax: null })).toBeNull();
  });

  it('builds one-tap Call and WhatsApp links from the stored number', () => {
    expect(telLink('201001234567')).toBe('tel:+201001234567');
    expect(waLink('+20 100 123 4567')).toBe('https://wa.me/201001234567');
  });
});
