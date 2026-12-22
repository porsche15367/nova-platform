import type { NotificationItem } from '@nova/shared';
import { translator } from '@/lib/i18n';
import { alertText } from '@/features/alerts/text';

const item = (data: Record<string, unknown>) =>
  ({
    id: 'n1',
    type: 'DEAL_CREATED',
    title: 'stored',
    body: 'stored',
    data,
    readAt: null,
    createdAt: '',
  }) as unknown as NotificationItem;

describe('alertText', () => {
  it('names who recorded the deal', () => {
    expect(alertText(translator('en'), item({ client: 'Omar', kind: 'RESERVATION', by: 'Sara' })).title).toBe(
      'Reservation / EOI by Sara',
    );
  });
  it('never ends on "by" when the name is missing', () => {
    expect(alertText(translator('en'), item({ client: 'Omar', kind: 'RESERVATION' })).title).toBe(
      'Reservation / EOI recorded',
    );
    expect(alertText(translator('ar'), item({ client: 'Omar', kind: 'RESERVATION' })).title).not.toContain(
      'بواسطة',
    );
  });
});
