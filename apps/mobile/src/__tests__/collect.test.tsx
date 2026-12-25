import type { CollectionItem, Me, NotificationItem } from '@nova/shared';
import { ApiError } from '@nova/api-client';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { notificationHref, alertHref } from '@/features/alerts/link';
import { CollectRow } from '@/features/collect/collect-row';
import { refusal, tomorrowMorning } from '@/features/collect/collect-text';
import { translator } from '@/lib/i18n';
import { collectsFirst, seesCollections } from '@/lib/me';
import { queryClient } from '@/lib/query';

const me = (roles: string[], modules = ['brokerage', 'finance'], groupRole: string | null = null) =>
  ({
    activeCompanyId: 'co1',
    activeCompany: { id: 'co1', name: 'Nova', modules },
    groupRole,
    memberships: roles.map((role) => ({ companyId: 'co1', role })),
  }) as unknown as Me;

describe('who sees To collect', () => {
  it('opens on it for the accountant, and lists it under More for the CEO and the GM', () => {
    expect(collectsFirst(me(['FINANCE']))).toBe(true);
    for (const m of [me(['GM']), me([], undefined, 'CEO'), me(['FINANCE', 'TEAM_LEADER'])]) {
      expect(seesCollections(m)).toBe(true);
      expect(collectsFirst(m)).toBe(false);
    }
  });
  it('stays hidden from sales, and in a company without finance', () => {
    for (const r of ['SALESMAN', 'TEAM_LEADER', 'SALES_MANAGER', 'DIRECTOR', 'OPERATIONS', 'ADMIN'])
      expect(seesCollections(me([r]))).toBe(false);
    expect(seesCollections(me(['FINANCE'], ['brokerage']))).toBe(false);
    expect(collectsFirst(me(['FINANCE'], ['brokerage']))).toBe(false);
    expect(collectsFirst(undefined)).toBe(false);
  });
});

describe('where a reminder leads', () => {
  const deal = { pathname: '/to-collect/[id]', params: { id: 'd1' } };
  it('opens the deal, or the list when there are several', () => {
    expect(alertHref({ type: 'COLLECT_DUE', dealId: 'd1', leadId: null })).toEqual(deal);
    expect(
      notificationHref({
        type: 'COLLECT_DUE',
        leadId: null,
        data: { dealId: 'd1' },
      } as unknown as NotificationItem),
    ).toEqual(deal);
    expect(alertHref({ type: 'COLLECT_MANY' })).toBe('/to-collect');
  });
  it('still opens the lead for the salesman whose client is late, and nothing for other alerts', () => {
    expect(alertHref({ type: 'CLIENT_LATE', leadId: 'l1', dealId: 'd1' })).toEqual({
      pathname: '/lead/[id]',
      params: { id: 'l1' },
    });
    expect(alertHref({ type: 'MONTH_SUMMARY', leadId: null })).toBeNull();
  });
});

describe('a reservation alert', () => {
  const n = { type: 'RESERVATION_ENDED' as const, leadId: 'l1', dealId: 'd1' };
  afterEach(() => queryClient.clear());
  it('opens the lead for sales, and nothing for an accountant who cannot read leads', () => {
    queryClient.setQueryData(['me'], me(['TEAM_LEADER']));
    expect(alertHref(n)).toEqual({ pathname: '/lead/[id]', params: { id: 'l1' } });
    queryClient.setQueryData(['me'], me(['FINANCE']));
    expect(alertHref(n)).toBeNull();
  });
});

describe('CollectRow', () => {
  const item: CollectionItem = {
    dealId: 'd1',
    clientName: 'Mona Adel',
    salesmanName: 'Youssef',
    unit: 'A-12',
    project: null,
    developer: null,
    planStatus: 'CHECKED',
    price: 100_000_000,
    paid: 0,
    next: { amount: 10_000_000, dueDate: '2026-12-20', daysLate: 5 },
    remind: null,
  };
  it('shows what is due and how late it is, and opens the deal', async () => {
    const onOpen = jest.fn();
    await render(<CollectRow d={item} onOpen={onOpen} />);
    expect(screen.getByText(/100,000\.00/)).toBeTruthy();
    expect(screen.getByText('Due 20 Dec 2026 · 5 days late')).toBeTruthy();
    expect(screen.queryByText(/Payment plan/)).toBeNull();
    await fireEvent.press(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith('d1');
  });
  it('says when the plan is missing', async () => {
    await render(<CollectRow d={{ ...item, next: null, planStatus: 'MISSING' }} onOpen={jest.fn()} />);
    expect(screen.getByText('Payment plan: Plan missing')).toBeTruthy();
  });
});

it('says a refusal in the reader’s language', () => {
  const e = new ApiError(409, 'This is more than what is left of the price', { code: 'OVER_PRICE' });
  expect(refusal(translator('ar'), e)).toBe('هذا أكثر من المتبقي من السعر.');
  expect(refusal(translator('en'), new Error('x'))).toBe(translator('en').t('common.error'));
});

it('offers tomorrow at 10 for a new reminder, across a month end', () => {
  expect(tomorrowMorning(new Date(2026, 11, 31, 23, 50))).toEqual(new Date(2027, 0, 1, 10));
});
