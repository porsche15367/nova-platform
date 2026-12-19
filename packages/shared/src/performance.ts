/**
 * Targets add up: a team of 7 salesmen needs 70 interested a day and 35 meetings a week.
 * Personal targets override the company default for that salesman.
 */
export interface Target {
  interestedPerDay: number;
  meetingsPerWeek: number;
}

export function sumTargets(targets: Target[]): Target {
  return targets.reduce(
    (acc, t) => ({
      interestedPerDay: acc.interestedPerDay + t.interestedPerDay,
      meetingsPerWeek: acc.meetingsPerWeek + t.meetingsPerWeek,
    }),
    { interestedPerDay: 0, meetingsPerWeek: 0 },
  );
}

export interface PerformanceCounts {
  callBack: number;
  interested: number;
  meeting: number;
  notInterested: number;
  notReachable: number;
  reservation: number;
  doneDeal: number;
  firstActions: number;
  responseSecondsTotal: number;
}

export const EMPTY_COUNTS: PerformanceCounts = {
  callBack: 0,
  interested: 0,
  meeting: 0,
  notInterested: 0,
  notReachable: 0,
  reservation: 0,
  doneDeal: 0,
  firstActions: 0,
  responseSecondsTotal: 0,
};

export function addCounts(a: PerformanceCounts, b: PerformanceCounts): PerformanceCounts {
  const out = { ...a };
  for (const k of Object.keys(out) as (keyof PerformanceCounts)[]) out[k] = a[k] + b[k];
  return out;
}

export function averageResponseMinutes(c: PerformanceCounts): number | null {
  return c.firstActions ? Math.round(c.responseSecondsTotal / c.firstActions / 6) / 10 : null;
}

/** Saturday is the first day of the working week in Egypt. Returns YYYY-MM-DD of that Saturday. */
export function weekStart(day: string): string {
  const d = new Date(day + 'T00:00:00Z');
  const back = (d.getUTCDay() + 1) % 7; // Sat=6 -> 0
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}
