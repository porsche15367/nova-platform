// The database schema, one file per area. drizzle-kit and the app both read it through this file.
// base comes first: the others use its column helpers and enums as they load.
export * from './base';
export * from './org';
export * from './hr';
export * from './attendance';
export * from './leads';
export * from './deals';
export * from './notifications';
export * from './inventory';
export * from './collections';
export * from './finance-books';
export * from './finance-payments';
export * from './commissions';
export * from './payroll';
