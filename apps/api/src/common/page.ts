import { createHash } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import { and, isNull, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Page } from '@nova/shared';

/** Default and largest page size for every list endpoint. */
export const PAGE_DEFAULT = 50;
export const PAGE_MAX = 100;
/** Lists bounded by the org's shape (units, placements, move targets, personal targets) are not paged, only capped. */
export const STRUCTURE_MAX = 2000;
/** Longest cursor accepted. Text keys (names, unit codes) travel inside it, each up to CURSOR_VALUE_MAX. */
export const CURSOR_MAX = 2048;
const CURSOR_VALUE_MAX = 512;

const log = new Logger('Paging');
/** A capped structure list that reached the cap was cut: say so in the logs rather than truncate silently. */
export function warnIfCapped<T>(rows: T[], what: string, cap = STRUCTURE_MAX): T[] {
  if (rows.length >= cap) log.warn(`${what}: reached the ${cap} row cap, the list is cut`);
  return rows;
}

/** `limit` and `cursor` for a list endpoint's query schema. */
export const pageQuery = {
  limit: z.coerce.number().int().min(1).max(PAGE_MAX).optional(),
  // No length limit here: decodeCursor refuses an oversized cursor with the same INVALID_CURSOR code as any other.
  cursor: z.string().optional(),
};

/**
 * One sort key of a keyset page. `cast` is the Postgres type the key is compared as; cursor values travel as text
 * (`col::text`), so timestamps keep their microseconds and nothing is lost between pages.
 * A nullable key sorts NULLS LAST in both directions, matching its index.
 */
export interface Key {
  col: AnyColumn;
  dir: 'asc' | 'desc';
  nullable?: boolean;
  cast: 'timestamptz' | 'date' | 'text' | 'uuid' | 'bigint' | 'int';
}

type CursorValue = string | null;

/**
 * ORDER BY for the keys, always NULLS LAST (also on NOT NULL columns, so a DESC key matches its
 * `DESC NULLS LAST` index). The last key must be unique (the id).
 */
export function keysetOrder(keys: Key[]): SQL[] {
  return keys.map((k) => (k.dir === 'asc' ? sql`${k.col} asc nulls last` : sql`${k.col} desc nulls last`));
}

/** The key values of a row as text, to select alongside it for the next cursor. */
export function keysetSelect(keys: Key[]): Record<string, SQL<string | null>> {
  return Object.fromEntries(keys.map((k, i) => [`k${i}`, sql<string | null>`${k.col}::text`]));
}
export function keysetValues(row: Record<string, unknown>, n: number): CursorValue[] {
  return Array.from({ length: n }, (_, i) => (row[`k${i}`] as string | null) ?? null);
}

/**
 * Rows strictly after `values` in the keys' order: (k1 after v1) OR (k1 = v1 AND k2 after v2) OR ...
 * With NULLS LAST, nothing non-null comes after a NULL, and NULLs come after every value.
 */
export function keysetAfter(keys: Key[], values: CursorValue[]): SQL | undefined {
  const typed = (k: Key, v: string) => sql`${v}::${sql.raw(k.cast)}`;
  // Every key NOT NULL and in one direction: a row comparison, which Postgres turns into an index range,
  // so a deep page reads only its own rows. Mixed directions or nullable keys need the OR chain below.
  if (keys.every((k) => !k.nullable && k.dir === keys[0].dir) && values.every((v) => v !== null)) {
    const cols = sql.join(keys.map((k) => sql`${k.col}`), sql`, `);
    const vals = sql.join(keys.map((k, i) => typed(k, values[i] as string)), sql`, `);
    return keys[0].dir === 'asc' ? sql`(${cols}) > (${vals})` : sql`(${cols}) < (${vals})`;
  }
  const same = (k: Key, v: CursorValue) => (v === null ? isNull(k.col) : sql`${k.col} = ${typed(k, v)}`);
  const after = (k: Key, v: CursorValue): SQL | undefined => {
    if (v === null) return undefined; // nothing sorts after NULL within this key
    const cmp = k.dir === 'asc' ? sql`${k.col} > ${typed(k, v)}` : sql`${k.col} < ${typed(k, v)}`;
    return k.nullable ? or(cmp, isNull(k.col)) : cmp;
  };
  const branches: SQL[] = [];
  keys.forEach((k, i) => {
    const a = after(k, values[i] ?? null);
    if (!a) return;
    branches.push(and(...keys.slice(0, i).map((p, j) => same(p, values[j] ?? null)), a)!);
  });
  return branches.length ? or(...branches) : sql`false`;
}

/** A short, stable hash of the filters a cursor was made for, so it can't be reused with other filters. */
export function filterHash(filters: Record<string, unknown>): string {
  const clean = Object.fromEntries(
    Object.entries(filters)
      .filter(([k, v]) => v !== undefined && v !== null && v !== '' && v !== false && k !== 'cursor' && k !== 'limit')
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return createHash('sha256').update(JSON.stringify(clean)).digest('base64url').slice(0, 12);
}

const cursorSchema = z.object({ v: z.array(z.string().max(CURSOR_VALUE_MAX).nullable()).min(1).max(8), f: z.string().max(16) }).strict();

function invalid(): never {
  throw new BadRequestException({ code: 'INVALID_CURSOR', message: 'This list moved on. Reload it from the top.' });
}

export function encodeCursor(values: CursorValue[], hash: string): string {
  return Buffer.from(JSON.stringify({ v: values, f: hash })).toString('base64url');
}

/** Strict decode: any malformed, oversized or foreign cursor is a 400 INVALID_CURSOR, never a 500. */
/** A whole number that fits a signed integer of `bits` + 1 bits (Postgres int: 31, bigint: 63). */
function inRange(v: string, bits: number): boolean {
  if (!/^-?\d{1,20}$/.test(v)) return false;
  const n = BigInt(v);
  const max = (1n << BigInt(bits)) - 1n;
  return n >= -max - 1n && n <= max;
}

/** A cursor value must parse as its key's type, so an edited value is a 400, never a database cast error. */
const CAST_OK: Record<Key['cast'], (v: string) => boolean> = {
  timestamptz: (v) => /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)?$/.test(v) && !Number.isNaN(Date.parse(v.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'))),
  date: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)),
  uuid: (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
  bigint: (v) => inRange(v, 63),
  int: (v) => inRange(v, 31),
  text: () => true,
};

export function decodeCursor(cursor: string, hash: string, keys: Key[]): CursorValue[] {
  const n = keys.length;
  if (cursor.length > CURSOR_MAX || !/^[A-Za-z0-9_-]+$/.test(cursor)) invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    invalid();
  }
  const r = cursorSchema.safeParse(parsed);
  if (!r.success || r.data.f !== hash || r.data.v.length !== n) invalid();
  r.data.v.forEach((v, i) => {
    if (v === null ? !keys[i].nullable : !CAST_OK[keys[i].cast](v)) invalid();
  });
  return r.data.v;
}

/**
 * Everything a keyset list needs: the extra WHERE for the cursor (AND it after the access scope),
 * the ORDER BY, the LIMIT (one extra row to know if there is more), and how to build the page.
 */
export function keyset(keys: Key[], q: { limit?: number; cursor?: string }, filters: Record<string, unknown>) {
  const hash = filterHash(filters);
  const limit = Math.min(q.limit ?? PAGE_DEFAULT, PAGE_MAX);
  const values = q.cursor ? decodeCursor(q.cursor, hash, keys) : null;
  return {
    where: values ? keysetAfter(keys, values) : undefined,
    orderBy: keysetOrder(keys),
    select: keysetSelect(keys),
    limit: limit + 1,
    /** Rows come back with the k0..kn columns; this trims the extra row and makes the next cursor. */
    page<R extends Record<string, unknown>, T>(rows: R[], map: (r: R) => T): Page<T> {
      const more = rows.length > limit;
      const kept = more ? rows.slice(0, limit) : rows;
      const last = kept[kept.length - 1];
      // Drop the k0..kn helper columns before the row is shaped for the API.
      const clean = (r: R) => {
        const o: Record<string, unknown> = { ...r };
        for (let i = 0; i < keys.length; i++) delete o[`k${i}`];
        return map(o as R);
      };
      return {
        items: kept.map(clean),
        nextCursor: more && last ? encodeCursor(keysetValues(last, keys.length), hash) : null,
      };
    },
  };
}
