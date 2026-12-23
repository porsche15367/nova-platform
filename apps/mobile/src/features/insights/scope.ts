import type { AppRole } from '@/lib/me';
import type { Scope } from './dashboard-view';

/** The widest view the person has: the group for the CEO, the company for the GM, then the unit, then the team. */
export function topScope(roles: AppRole[]): Scope | 'GROUP' | null {
  if (roles.includes('CEO')) return 'GROUP';
  if (roles.includes('GM') || roles.includes('DIRECTOR')) return 'COMPANY';
  if (roles.includes('SALES_MANAGER')) return 'SALES_UNIT';
  if (roles.includes('TEAM_LEADER')) return 'TEAM';
  return null;
}
