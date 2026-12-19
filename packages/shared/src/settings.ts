import type { Role } from './roles';

export interface AutoSwitchStep {
  enabled: boolean;
  /** Minutes after the clock runs out (or after the previous step) before this move happens. */
  afterMinutes: number;
}

export interface CompanyRules {
  /** Minutes for a first action at every level of the chain. */
  clockMinutes: number;
  /** Cold calls run on the clock too. Off by default. */
  coldCallsUseClock: boolean;
  /** Roles above the holder who get the no-action alert. The holder always gets it. */
  alertRoles: Array<Role | 'CEO'>;
  autoSwitch: {
    /** Another salesman in the same team, the one with the fewest open fresh leads. */
    sameTeam: AutoSwitchStep;
    /** Another team under the same sales manager. Goes to that team leader. */
    sameUnit: AutoSwitchStep;
    /** Another sales manager. */
    otherUnit: AutoSwitchStep;
  };
  targets: { interestedPerDay: number; meetingsPerWeek: number };
  recycleRoles: Role[];
  recycleSuggestAfterDays: number;
}

export const DEFAULT_RULES: CompanyRules = {
  clockMinutes: 15,
  coldCallsUseClock: false,
  alertRoles: ['TEAM_LEADER', 'SALES_MANAGER', 'DIRECTOR', 'GM'],
  autoSwitch: {
    sameTeam: { enabled: false, afterMinutes: 0 },
    sameUnit: { enabled: false, afterMinutes: 15 },
    otherUnit: { enabled: false, afterMinutes: 15 },
  },
  targets: { interestedPerDay: 10, meetingsPerWeek: 5 },
  recycleRoles: ['TEAM_LEADER', 'SALES_MANAGER', 'GM'],
  recycleSuggestAfterDays: 14,
};

/** Merge stored (possibly partial or older) rules over the defaults. */
export function resolveRules(stored: Partial<CompanyRules> | null | undefined): CompanyRules {
  const s = stored ?? {};
  return {
    ...DEFAULT_RULES,
    ...s,
    autoSwitch: {
      sameTeam: { ...DEFAULT_RULES.autoSwitch.sameTeam, ...s.autoSwitch?.sameTeam },
      sameUnit: { ...DEFAULT_RULES.autoSwitch.sameUnit, ...s.autoSwitch?.sameUnit },
      otherUnit: { ...DEFAULT_RULES.autoSwitch.otherUnit, ...s.autoSwitch?.otherUnit },
    },
    targets: { ...DEFAULT_RULES.targets, ...s.targets },
  };
}
