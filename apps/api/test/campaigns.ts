import { Client } from 'pg';
import type { LeadSource } from '@nova/shared';

const made = new Map<LeadSource, Promise<string>>();

/** An active campaign on this channel in the demo company, for tests that need a fresh lead. Made once per file. */
export function campaign(channel: LeadSource): Promise<string> {
  let id = made.get(channel);
  if (!id) made.set(channel, (id = make(channel)));
  return id;
}

async function make(channel: LeadSource) {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    const r = await c.query(
      `insert into campaigns (company_id, name, channel, starts_on) select id, $1, $2, '2026-01-01' from companies where slug = 'nova-marketing' returning id`,
      [`Test ${channel}`, channel],
    );
    return r.rows[0].id as string;
  } finally {
    await c.end();
  }
}
