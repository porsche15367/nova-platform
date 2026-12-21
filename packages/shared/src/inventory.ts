import type { DealKind, FinanceStatus, PropertyType } from './leads';

/** Where a property stands in the company's stock. */
export const PROPERTY_STATUSES = ['AVAILABLE', 'RESERVED', 'SOLD'] as const;
export type PropertyStatus = (typeof PROPERTY_STATUSES)[number];

export const FINISHINGS = ['CORE_SHELL', 'SEMI_FINISHED', 'FULLY_FINISHED', 'FURNISHED'] as const;
export type Finishing = (typeof FINISHINGS)[number];

/** Who may add and change inventory. Everyone in a brokerage company can view it. */
export const INVENTORY_EDITORS = ['CEO', 'GM', 'OPERATIONS', 'ADMIN'] as const;

export interface DeveloperItem {
  id: string;
  name: string;
  notes: string | null;
  projects: number;
  properties: number;
  available: number;
  reserved: number;
  sold: number;
}

export interface ProjectItem {
  id: string;
  developerId: string;
  developerName: string;
  name: string;
  location: string | null;
  deliveryYear: number | null;
  notes: string | null;
  properties: number;
  available: number;
  /** Lowest price among available properties, in whole Egyptian pounds. */
  priceFrom: number | null;
}

export interface PropertyItem {
  id: string;
  projectId: string;
  projectName: string;
  developerId: string;
  developerName: string;
  code: string;
  propertyType: PropertyType;
  building: string | null;
  floor: number | null;
  areaSqm: number | null;
  rooms: number | null;
  bathrooms: number | null;
  finishing: Finishing | null;
  /** Whole Egyptian pounds. */
  price: number;
  status: PropertyStatus;
  notes: string | null;
  updatedAt: string;
}

/** The live deal that holds a reserved or sold unit. Shown only to people who may see that deal. */
export interface PropertyHolder {
  dealId: string;
  kind: DealKind;
  /** Whole Egyptian pounds. */
  value: number;
  financeStatus: FinanceStatus;
  createdAt: string;
  leadId: string;
  /** False when the viewer may see the deal but not open its lead. */
  canOpenLead: boolean;
  clientName: string;
  salesmanName: string;
}

export interface PropertyHolderResult {
  holder: PropertyHolder | null;
  /** A live deal holds the unit, but it belongs to a team the viewer can't see. */
  elsewhere: boolean;
  /** More live deals on the same unit that the viewer can see, besides the one shown. */
  otherLiveDeals: number;
}

/** Changing the status of a unit that a live deal holds is refused with this code unless the request says releaseLiveDeal. */
export const LIVE_DEAL_CONFLICT = 'LIVE_DEAL';

export interface DeveloperInput {
  name: string;
  notes?: string | null;
}

export interface ProjectInput {
  developerId: string;
  name: string;
  location?: string | null;
  deliveryYear?: number | null;
  notes?: string | null;
}

export interface PropertyInput {
  projectId: string;
  code: string;
  propertyType: PropertyType;
  building?: string | null;
  floor?: number | null;
  areaSqm?: number | null;
  rooms?: number | null;
  bathrooms?: number | null;
  finishing?: Finishing | null;
  price: number;
  status?: PropertyStatus;
  notes?: string | null;
}

/** Totals for the Inventory header, counted on the server. */
export interface InventorySummary {
  developers: number;
  projects: number;
  properties: number;
  available: number;
  reserved: number;
  sold: number;
}
