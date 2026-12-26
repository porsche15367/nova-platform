import type { AttendanceToday, Me, NotificationItem } from '@nova/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@nova/api-client';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { alertHref, notificationHref } from '@/features/alerts/link';
import { CheckInBar } from '@/features/hr/check-in';
import { whereAmI } from '@/features/hr/where';
import { api } from '@/lib/api';
import { answersLeave, isStaff } from '@/lib/me';
import { queryClient } from '@/lib/query';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'View' },
  FadeInUp: {},
  FadeOutUp: {},
}));
jest.mock('expo-location', () => ({
  Accuracy: { Highest: 5 },
  requestForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const me = (roles: string[], modules = ['brokerage', 'hr'], groupRole: string | null = null) =>
  ({
    activeCompanyId: 'co1',
    activeCompany: { id: 'co1', name: 'Nova', modules },
    groupRole,
    memberships: roles.map((role) => ({ companyId: 'co1', role })),
  }) as unknown as Me;
const alert = (type: string, data: object = {}) =>
  ({ type, leadId: null, data }) as unknown as NotificationItem;

const permission = (granted: boolean) =>
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ granted } as never);
const phoneAt = (at: object) => {
  permission(true);
  jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(true);
  jest.mocked(Location.getCurrentPositionAsync).mockResolvedValue({
    coords: { latitude: 30.05, longitude: 31.23, accuracy: 12.4 },
    ...at,
  } as never);
};

afterEach(() => {
  queryClient.clear();
  jest.restoreAllMocks();
});

describe('who has My work', () => {
  it('is everyone the company employs, but not the CEO or a company without HR', () => {
    for (const r of ['SALESMAN', 'TEAM_LEADER', 'FINANCE', 'HR']) expect(isStaff(me([r]))).toBe(true);
    expect(isStaff(me([], undefined, 'CEO'))).toBe(false);
    expect(isStaff(me(['SALESMAN'], ['brokerage']))).toBe(false);
    expect(isStaff(undefined)).toBe(false);
  });
  it('lets managers and HR answer requests, not salesmen', () => {
    expect(answersLeave(me(['TEAM_LEADER']))).toBe(true);
    expect(answersLeave(me([], undefined, 'CEO'))).toBe(true);
    expect(answersLeave(me(['SALESMAN']))).toBe(false);
  });
});

describe('where news about work leads', () => {
  it('opens the page it is about, also for an accountant and from a push', () => {
    queryClient.setQueryData(['me'], me(['FINANCE'], ['finance', 'hr']));
    const mine = { myWork: true };
    expect(notificationHref(alert('LEAVE_APPROVED', mine))).toBe('/work/time-off');
    expect(notificationHref(alert('CHECK_IN_REMINDER', mine))).toBe('/work/attendance');
    expect(notificationHref(alert('SALARY_PAID', mine))).toBe('/work/pay');
    expect(notificationHref(alert('LETTER_READY', mine))).toBe('/work/letters');
    expect(notificationHref(alert('INTERVIEW_SOON'))).toBe('/work/jobs');
    expect(alertHref({ type: 'RESIGNATION_ACCEPTED', myWork: true })).toBe('/work/file');
  });
  it('opens requests only for someone who answers them', () => {
    queryClient.setQueryData(['me'], me(['TEAM_LEADER']));
    expect(notificationHref(alert('LEAVE_ASKED', { leave: true }))).toBe('/work/requests');
    queryClient.setQueryData(['me'], me(['SALESMAN']));
    expect(notificationHref(alert('LEAVE_ASKED', { leave: true }))).toBeNull();
  });
});

describe('where the phone is', () => {
  it('sends the point, its error and the same mark every time', async () => {
    phoneAt({});
    const here = await whereAmI();
    expect(here).toMatchObject({ lat: 30.05, lng: 31.23, accuracy: 12 });
    expect(here.device).toBeTruthy();
    expect((await whereAmI()).device).toBe(here.device);
  });
  it('refuses without permission, with location off, and with a made-up location', async () => {
    permission(false);
    await expect(whereAmI()).rejects.toMatchObject({ why: 'denied' });
    phoneAt({ mocked: true });
    await expect(whereAmI()).rejects.toMatchObject({ why: 'fake' });
    phoneAt({});
    jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(false);
    await expect(whereAmI()).rejects.toMatchObject({ why: 'off' });
  });
});

describe('CheckInBar', () => {
  const today = (due: 'IN' | 'OUT' | null) =>
    ({ ready: true, away: null, due, day: {} }) as unknown as AttendanceToday;
  const show = async (due: 'IN' | 'OUT' | null) => {
    queryClient.setQueryData(['me'], me(['SALESMAN']));
    jest.spyOn(api.hr, 'myToday').mockResolvedValue(today(due));
    await render(
      <QueryClientProvider client={queryClient}>
        <CheckInBar />
      </QueryClientProvider>,
    );
  };
  it('checks in from where the phone is, and says how far when it is not at the office', async () => {
    phoneAt({});
    const far = new ApiError(409, 'Too far', { code: 'FAR', meters: 2300, office: 'Head office' });
    const checkIn = jest.spyOn(api.hr, 'checkIn').mockRejectedValue(far);
    await show('IN');
    await fireEvent.press(await screen.findByRole('button', { name: 'Check in' }));
    await waitFor(() =>
      expect(checkIn).toHaveBeenCalledWith(expect.objectContaining({ lat: 30.05, accuracy: 12 })),
    );
    expect(await screen.findByText(/2\.3 km from Head office/)).toBeTruthy();
  });
  it('offers the settings when location is not allowed', async () => {
    permission(false);
    await show('OUT');
    await fireEvent.press(await screen.findByRole('button', { name: 'Check out' }));
    expect(await screen.findByRole('button', { name: 'Open settings' })).toBeTruthy();
  });
  it('is gone when nothing is due', async () => {
    await show(null);
    await act(async () => undefined);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
