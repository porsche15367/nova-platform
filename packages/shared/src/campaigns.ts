import type { LeadSource, LostReason } from './leads';

export const CAMPAIGN_STATUSES = ['ACTIVE', 'CLOSED'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

/** A campaign as a choice: on the Add lead form, on a lead, or in a filter. */
export interface CampaignOption {
  id: string;
  name: string;
  channel: LeadSource;
  status: CampaignStatus;
}

export interface CampaignItem extends CampaignOption {
  project: { id: string; name: string } | null;
  /** Business days, YYYY-MM-DD. */
  startsOn: string;
  endsOn: string | null;
  /** Total spend in EGP. */
  budget: number | null;
  notes: string | null;
  leads: number;
  createdAt: string;
}

export interface CampaignInput {
  name: string;
  channel: LeadSource;
  projectId?: string | null;
  startsOn: string;
  endsOn?: string | null;
  budget?: number | null;
  notes?: string | null;
  status?: CampaignStatus;
}

/** What the leads created in a period went on to do. Each lead counts once in each column. */
export interface CampaignCounts {
  leads: number;
  /** Interested, or anything beyond it. */
  interested: number;
  meetings: number;
  reservations: number;
  doneDeals: number;
  /** Value of the done deals, in EGP. */
  dealValue: number;
  /** From the lead being added to a salesman's first outcome. */
  avgFirstResponseMinutes: number | null;
  lost: Partial<Record<LostReason, number>>;
}

export interface CampaignStats extends CampaignCounts {
  /** Null: fresh leads with no campaign, such as those added before campaigns existed. */
  campaign: CampaignOption | null;
  budget: number | null;
  /** Budget over all of the campaign's leads and done deals ever, whatever period is on screen. */
  costPerLead: number | null;
  costPerDeal: number | null;
}

export interface CampaignInsights {
  from: string;
  to: string;
  totals: CampaignCounts;
  campaigns: CampaignStats[];
  channels: Array<CampaignCounts & { channel: LeadSource }>;
  /** Projects that have a campaign, for the filter. */
  projects: Array<{ id: string; name: string }>;
}

/** Lead to done deal, as a whole percent. */
export const conversionPct = (c: Pick<CampaignCounts, 'leads' | 'doneDeals'>) => (c.leads ? Math.round((c.doneDeals / c.leads) * 100) : 0);
