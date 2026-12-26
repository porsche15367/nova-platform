import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Me, NotificationItem, Role } from '@nova/shared';
import { notificationLink } from '../ui/notifications-menu';
import { Session } from './session';

const as = (role: Role) =>
  ({ activeCompanyId: 'c', activeCompany: { modules: ['brokerage'] }, memberships: [{ companyId: 'c', role }] }) as unknown as Me;

describe('lead links', () => {
  let s: Session;
  const url = (link: ReturnType<typeof notificationLink>) => (link && !Array.isArray(link) ? TestBed.inject(Router).serializeUrl(link) : link);

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    s = TestBed.inject(Session);
  });

  it("opens the client in a salesman's own list, not just the list", () => {
    s.me.set(as('SALESMAN'));
    expect(url(s.leadLink('l1'))).toBe('/leads?lead=l1');
    expect(url(notificationLink(s, { type: 'LEAD_ASSIGNED', leadId: 'l1', data: {} } as unknown as NotificationItem))).toBe('/leads?lead=l1');
  });

  it('opens the lead page for managers, and nothing for finance', () => {
    s.me.set(as('TEAM_LEADER'));
    expect(url(s.leadLink('l1'))).toBe('/lead/l1');
    s.me.set(as('FINANCE'));
    expect(s.leadLink('l1')).toBeNull();
  });
});
