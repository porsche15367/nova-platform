import { describe, expect, it } from 'vitest';
import { scrubText, scrubUrl } from './scrub';

describe('scrubbing errors before they are reported', () => {
  it('drops the values of a failed query but keeps the query', () => {
    const t = scrubText(
      'Failed query: insert into "clients" ("name","phone") values ($1,$2)\nparams: Mona Adel,01001234567',
    );
    expect(t).toContain('insert into "clients"');
    expect(t).not.toMatch(/Mona|0100/);
  });
  it('masks emails and phone numbers, in either set of digits', () => {
    expect(scrubText('no user mona@client.com or +20 100 123 4567 or 01001234567 or ٠١٠٠١٢٣٤٥٦٧')).toBe(
      'no user [email] or [number] or [number] or [number]',
    );
  });
  it('leaves ids and short numbers alone', () => {
    const t = 'lead 12345678-1234-4123-8123-123456789012 took 1500 ms, status 503';
    expect(scrubText(t)).toBe(t);
  });
  it('cuts the query string off an address', () => {
    expect(scrubUrl('/api/leads?q=0100')).toBe('/api/leads');
  });
});
