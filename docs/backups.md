# Backups and recovery

The worker backs up the database once a day, and once when it starts if the last backup is over a day old. Each backup:

1. is a `pg_dump` of the whole database, saved in the private storage bucket under `backups/`;
2. gets a `.json` beside it with the row count of every table at that moment;
3. is downloaded again, restored into a scratch database (`nova_restore_check`) on the same server, compared table by table, and the scratch database is dropped.

If any step fails, the worker logs `Backup failed` and reports it to error tracking. It tries again every 15 minutes.
Backups are kept for 30 days (`BACKUP_KEEP_DAYS`), and the newest 7 are always kept. `BACKUP_ENABLED=false` turns them off.
Past 1 GB the automatic restore check is skipped, so it can't fill the live disk. Do it by hand then.

**What you can lose:** up to a day of work (what was entered since the last backup). For less, turn on Railway's point-in-time recovery.

**Not covered:** the contract pages. They sit in the same bucket and have no second copy. The backups share that bucket too, so losing the bucket loses both.

## By hand

Run these in the `worker` or `api` service, for example with `railway ssh`:

```bash
node dist/backup.js now      # take one and check it, e.g. before a risky change
node dist/backup.js list
```

## Restoring

Never restore over the live database. The command refuses it, and refuses any database that already has tables.

1. Create a new, empty Postgres (18 or newer) in the same Railway project.
2. In the `worker` service: `RESTORE_DATABASE_URL="<the new database's URL>" node dist/backup.js restore latest`, or a key from `list`. It ends with how many tables match.
3. Look around in the new database, then stop `api` and `worker`, point `DATABASE_URL` of both at it, and deploy.
4. Keep the old database until everyone has confirmed the data is right.
