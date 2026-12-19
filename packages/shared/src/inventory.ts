import type { PropertyType } from './leads';

/** Where a property stands in the company's stock. */
export const PROPERTY_STATUSES = ['AVAILABLE', 'RESERVED', 'SOLD'] as const;
export type PropertyStatus = (typeof PROPERTY_STATUSES)[number];

export const FINISHINGS = ['CORE_SHELL', 'SEMI_FINISHED', 'FULLY_FINISHED', 'FURNISHED'] as const;
export type Finishing = (typeof FINISHINGS)[number];

/** Who may add and change inventory. Everyone in a brokerage company can view it. */
export const INVENTORY_EDITORS = ['CEO', 'GM', 'DIRECTOR', 'OPERATIONS', 'ADMIN'] as const;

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
