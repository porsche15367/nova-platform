import type { CampaignCounts } from '@nova/shared';
import { funnelRows, lostRows, periodDays } from '@/features/insights/campaign-stats';
import { translator } from '@/lib/i18n';
import { seesCampaigns, seesMeetings } from '@/lib/me';

jest.mock('@/lib/api', () => ({ api: {} }));

const counts: CampaignCounts = {
  leads: 8,
  interested: 4,
  meetings: 2,
  reservations: 0,
  doneDeals: 1,
  dealValue: 5_000_000,
  avgFirstResponseMinutes: null,
  lost: { PRICE: 1, WRONG_NUMBER: 2 },
};

describe('campaign results', () => {
  it('works out each period, across a year end', () => {
    const now = new Date(2027, 0, 15);
    expect(periodDays('month', now)).toEqual({ from: '2027-01-01', to: '2027-01-15' });
    expect(periodDays('lastMonth', now)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodDays('last90', now)).toEqual({ from: '2026-10-18', to: '2027-01-15' });
  });

  it('gives each step its share of the leads, and no share with no leads', () => {
    const i = translator('en');
    expect(funnelRows(i, counts).map((r) => r.hint)).toEqual([
      undefined,
      '50% of leads',
      '25% of leads',
      '0% of leads',
      '13% of leads',
    ]);
    expect(funnelRows(i, { ...counts, leads: 0, interested: 0 })[1]!.hint).toBe('0% of leads');
  });

  it('lists the lost reasons, most common first', () => {
    expect(lostRows(translator('en'), counts).map((r) => r.value)).toEqual([2, 1]);
  });

  it('opens to the roles the server allows', () => {
    expect(seesCampaigns(['SALES_MANAGER'])).toBe(false);
    expect(seesCampaigns(['DIRECTOR'])).toBe(true);
    expect(seesMeetings(['SALESMAN'])).toBe(true);
    expect(seesMeetings(['OPERATIONS'])).toBe(false);
  });
});
