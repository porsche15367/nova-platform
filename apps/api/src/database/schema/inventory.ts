// Inventory: developer > project > property.
import { sql } from 'drizzle-orm';
import { bigint, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { companyId, createdAt, finishingEnum, id, propertyStatusEnum, propertyTypeEnum } from './base';

// ---------- Inventory: developer > project > property ----------

export const developers = pgTable(
  'developers',
  {
    id: id(),
    companyId: companyId(),
    name: text('name').notNull(),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('developers_company_name_uq').on(t.companyId, sql`lower(${t.name})`), index('developers_page_idx').on(t.companyId, t.name, t.id)],
);

export const projects = pgTable(
  'projects',
  {
    id: id(),
    companyId: companyId(),
    developerId: uuid('developer_id')
      .notNull()
      .references(() => developers.id),
    name: text('name').notNull(),
    location: text('location'),
    deliveryYear: integer('delivery_year'),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('projects_developer_name_uq').on(t.developerId, sql`lower(${t.name})`), index('projects_company_idx').on(t.companyId), index('projects_page_idx').on(t.developerId, t.name, t.id)],
);

/** One unit the company can sell. Code is the developer's unit number, unique inside its project. */
export const properties = pgTable(
  'properties',
  {
    id: id(),
    companyId: companyId(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    code: text('code').notNull(),
    propertyType: propertyTypeEnum('property_type').notNull(),
    building: text('building'),
    floor: integer('floor'),
    areaSqm: integer('area_sqm'),
    rooms: integer('rooms'),
    bathrooms: integer('bathrooms'),
    finishing: finishingEnum('finishing'),
    /** Whole Egyptian pounds. */
    price: bigint('price', { mode: 'number' }).notNull(),
    status: propertyStatusEnum('status').notNull().default('AVAILABLE'),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$defaultFn(() => new Date()),
  },
  (t) => [
    uniqueIndex('properties_project_code_uq').on(t.projectId, sql`lower(${t.code})`),
    index('properties_company_status_idx').on(t.companyId, t.status),
    index('properties_page_idx').on(t.projectId, t.code, t.id),
  ],
);
