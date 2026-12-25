import type { Agenda, LeadDetail, LeadReservation, LeadSummary, UnitMatch } from '@nova/shared';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { extendProblem, ReservationCard, reservationLabel } from '@/features/deals/reservation';
import { agendaItems } from '@/features/leads/agenda-items';
import { historyLine } from '@/features/leads/lead-text';
import { matchLine, matchReasons } from '@/features/leads/matching-units';
import { referrerDraft, referrerInput, referrerProblem } from '@/features/leads/referrer';
import { translator } from '@/lib/i18n';

// The sheets need native code the test runner hasn't got; nothing here opens one.
jest.mock('@gorhom/bottom-sheet', () => require('@gorhom/bottom-sheet/mock'));

const en = translator('en');
const ar = translator('ar');

describe('Reservation end', () => {
  it('says when it ends, ends today or ended', () => {
    expect(reservationLabel(en, '2027-01-08', '2026-12-25')).toMatch(/^Ends 8 Jan/);
    expect(reservationLabel(en, '2026-12-25', '2026-12-25')).toBe('Ends today');
    expect(reservationLabel(en, '2026-12-20', '2026-12-25')).toMatch(/^Ended 20 Dec/);
    expect(reservationLabel(ar, '2026-12-25', '2026-12-25')).toBe('ينتهي اليوم');
  });

  it('needs a later day within the limit, and a reason', () => {
    const today = '2026-12-25';
    expect(extendProblem(en, today, 'Waiting for the bank', today)).toBe('Pick a day after today.');
    expect(extendProblem(en, '2027-12-25', 'Waiting for the bank', today)).toBe(
      'Pick a day within 180 days.',
    );
    expect(extendProblem(en, '2027-01-05', ' ', today)).toBe('Write the reason.');
    expect(extendProblem(en, '2027-01-05', 'Waiting for the bank', today)).toBeNull();
  });

  it('offers Extend only to the people who may', async () => {
    const r: LeadReservation = {
      dealId: 'd1',
      unit: 'A-101',
      project: 'iCity',
      expiresOn: '2030-01-01',
      canExtend: false,
    };
    const onExtend = jest.fn();
    await render(<ReservationCard r={r} onExtend={onExtend} />);
    expect(screen.queryByRole('button')).toBeNull();
    await render(<ReservationCard r={{ ...r, canExtend: true }} onExtend={onExtend} />);
    await fireEvent.press(screen.getByRole('button'));
    expect(onExtend).toHaveBeenCalled();
  });
});

describe('Matching units', () => {
  const u = {
    propertyType: 'APARTMENT',
    rooms: 1,
    areaSqm: 90,
    developerName: 'Mountain View',
    sameProject: false,
    sameDeveloper: true,
    budget: 'OVER',
  } as UnitMatch;
  it('describes the unit and why it is offered', () => {
    expect(matchLine(en, u)).toBe(
      'Apartment · 1 room · 90 sqm · Mountain View'.replace('sqm', en.t('inv.sqm')),
    );
    expect(matchReasons(en, u).map((r) => r.text)).toEqual(['Same developer', 'A little over budget']);
    expect(matchReasons(en, { ...u, sameProject: true, budget: 'IN' }).map((r) => r.text)).toEqual([
      'Project they asked for',
    ]);
  });
});

describe('Referrer', () => {
  it('asks for what each kind needs and sends only that', () => {
    const none = referrerDraft(null);
    expect(referrerProblem(en, none)).toBeNull();
    expect(referrerInput(none)).toBeNull();
    expect(referrerProblem(en, { ...none, kind: 'CLIENT', phone: '010' })).toBe(
      'Enter the referrer’s phone number.',
    );
    expect(referrerProblem(en, { ...none, kind: 'EMPLOYEE' })).toBe('Pick an employee from the list.');
    expect(referrerProblem(en, { ...none, kind: 'OTHER', name: ' ' })).toBe('Write the referrer’s name.');
    expect(referrerInput(referrerDraft({ kind: 'EMPLOYEE', id: 'u1', name: 'Sara', phone: null }))).toEqual({
      kind: 'EMPLOYEE',
      userId: 'u1',
    });
  });
});

describe('Agenda', () => {
  const lead = (id: string) => ({ id }) as LeadSummary;
  const day: Agenda = {
    day: '2026-12-25',
    today: '2026-12-25',
    late: [],
    items: [],
    lateTotal: 0,
    total: 0,
    days: [],
  };
  it('puts what is late first and says when the list was cut short', () => {
    const items = agendaItems(en, { ...day, late: [lead('a')], lateTotal: 3, items: [lead('b')], total: 1 });
    expect(items.map((x) => x.key)).toEqual(['late', 'a', 'late-cut', 'next', 'b']);
    expect(items[2]).toMatchObject({ text: 'Showing the first 1 of 3.' });
  });
  it('says so when nothing is planned', () => {
    expect(agendaItems(en, day)[0]).toMatchObject({ text: 'Nothing planned today.' });
    expect(agendaItems(en, { ...day, day: '2026-12-26' })[0]).toMatchObject({
      text: 'Nothing planned on this day.',
    });
  });
});

describe('historyLine', () => {
  const event = (type: string, data: Record<string, unknown>) =>
    ({ id: 'e', type, data, actor: null, createdAt: '' }) as unknown as NonNullable<
      LeadDetail['history']
    >[number];
  it('names the new last day and why, the referrer, and a value far from the price', () => {
    expect(
      historyLine(en, event('RESERVATION_EXTENDED', { unit: 'A-101', to: '2027-01-08', reason: 'Bank' })),
    ).toMatch(/^Reservation of unit A-101 extended to 8 Jan.* · Bank$/);
    expect(historyLine(en, event('REFERRAL_CHANGED', { from: 'Sara' }))).toBe(
      'Referrer removed · Before: Sara',
    );
    expect(historyLine(en, event('DEAL_CREATED', { action: 'RESERVATION', percent: -90 }))).toContain(
      '90% below the list price',
    );
  });
});
