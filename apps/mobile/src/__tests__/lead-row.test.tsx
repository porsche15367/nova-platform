import type { LeadSummary } from '@nova/shared';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { LeadRow } from '@/features/leads/lead-row';

const lead: LeadSummary = {
  id: 'l1',
  kind: 'FRESH',
  status: 'NEW',
  stage: 'SALESMAN',
  client: { id: 'c1', name: 'Mona Adel', phone: '201001234567' },
  propertyType: 'APARTMENT',
  rooms: 3,
  bathrooms: 2,
  budgetMin: 4_000_000,
  budgetMax: 5_000_000,
  source: 'FACEBOOK',
  project: null,
  developer: null,
  note: null,
  holder: null,
  salesManager: null,
  teamLeader: null,
  salesman: null,
  team: null,
  assignedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  clockDeadline: new Date(Date.now() + 10 * 60_000).toISOString(),
  clockExpiredAt: null,
  callbackAt: null,
  meetingAt: null,
  meetingPlace: null,
  lostReason: null,
  notReachableCount: 0,
  lastActionAt: null,
  createdAt: new Date().toISOString(),
};

describe('LeadRow', () => {
  it('shows the client, what they want, and the clock for a new fresh lead', async () => {
    const onOpen = jest.fn();
    await render(<LeadRow lead={lead} onOpen={onOpen} />);
    expect(screen.getByText('Mona Adel')).toBeTruthy();
    expect(screen.getByText('Apartment, 3 rooms, 4M to 5M')).toBeTruthy();
    expect(screen.getByText('10 min left')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith('l1');
  });

  it('shows the outcome instead of the clock once an action is recorded', async () => {
    await render(
      <LeadRow lead={{ ...lead, status: 'INTERESTED', clockDeadline: null }} onOpen={jest.fn()} />,
    );
    expect(screen.getByText('Interested')).toBeTruthy();
    expect(screen.queryByText(/left$/)).toBeNull();
  });

  it('says where and when the meeting is, and why a lost lead was lost', async () => {
    const closed = { ...lead, clockDeadline: null };
    await render(
      <LeadRow
        lead={{ ...closed, status: 'MEETING', meetingAt: '2026-12-28T15:00:00Z', meetingPlace: 'SITE' }}
        onOpen={jest.fn()}
      />,
    );
    expect(screen.getByText(/Meeting 28 Dec.* · On site/)).toBeTruthy();
    await render(
      <LeadRow lead={{ ...closed, status: 'NOT_INTERESTED', lostReason: 'PRICE' }} onOpen={jest.fn()} />,
    );
    expect(screen.getByText(/Price is too high/)).toBeTruthy();
  });

  it('shows the fresh clock and the kept status on a moved lead', async () => {
    await render(<LeadRow lead={{ ...lead, status: 'INTERESTED' }} onOpen={jest.fn()} />);
    expect(screen.getByText('Interested')).toBeTruthy();
    expect(screen.getByText(/left$/)).toBeTruthy();
  });
});
