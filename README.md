# Nova platform

The Nova group's internal system. This first release is the **brokerage (sales) module**: leads from
marketing, routed through Operations, sales managers, team leaders and salesmen, with a response clock
on every hand-off, alerts up the chain, automatic switching, a full history, deals sent to Finance, and
dashboards for every level up to the CEO. Finance has started with the accounting books and payments that the CEO approves before any money goes out, payment plans on deals, and the accountant's "To collect" list with its reminders, cheques received and given, matching bank statements, a monthly summary for the CEO, and suppliers with their invoices, never the same one twice, cash that staff hold until they settle it, regular payments such as rent, the profit and loss and balance sheet, and the commission each developer owes, with what is expected each month and paying the team its share, and tax rates entered as settings. HR has employee files, attendance, time off and payroll; Back Office comes later as its own module.

## What's in the repo

A pnpm + Turborepo monorepo.

| Path | What | Stack |
| --- | --- | --- |
| `apps/api` | The API under `/api`, plus the timer worker (`dist/worker.js`) | NestJS, PostgreSQL (Drizzle ORM), Redis, BullMQ, Socket.IO |
| `apps/web` | The web app: English by default, Arabic right to left, light and dark | Angular 22 (standalone components, signals, zoneless), Tailwind CSS 4, served by Caddy |
| `apps/mobile` | The sales-only mobile app, Nova Properties, for iOS and Android | Expo, React Native, Expo Router, TanStack Query, Zustand |
| `packages/shared` | Enums, rules, API types and helpers used everywhere | TypeScript |
| `packages/api-client` | One typed client for web and mobile | TypeScript |

The finance module (`apps/api/src/finance`) keeps a company's books: the tree of accounts, entries, month locking and reports. Its rules (entries balance, posted entries never change, no money out without approval) are database triggers in `apps/api/drizzle/0015_finance_rules.sql`, with the cheque rules in `0022_cheque_rules.sql`. It is on for companies whose `modules` include `finance`.

The HR module (`apps/api/src/hr`) keeps a file for everyone who works in a company whose `modules` include `hr`: details, papers, contract and salary, seen only by the HR role and the CEO, with each employee seeing their own under My work. HR asks for a salary and the CEO approves it. In such a company logins and places in the org chart go only to people who have a file (`src/hr/employment.ts`), so nobody is typed in from the org chart. A file and its login always share one name and phone; that rule, the fixed salaries and the append-only history are triggers in `apps/api/drizzle/0045_employee_rules.sql`. HR is told 30 days before a contract, trial period or paper ends, and on the day.

Attendance (`src/hr/attendance.service.ts`) lets people check in and out only inside an office HR has marked, or from
anywhere on a day with a client meeting outside, read from the leads. A meeting at or before the start of work stands for
the morning check-in. `attendance-clock.service.ts` closes each day once, writing down who was absent, and reminds people
who forgot. Each day keeps the hours it had, so a change of the rules never changes the past. Nothing is counted until HR
sets an office and the hours. Browsers give a location only over HTTPS.

Time off (`src/hr/leave.service.ts`) goes to the closest head in the org chart who is not away, then to HR, whose answer is
final. Yearly days follow Egypt's labour law 14 of 2025 (`LEAVE_LAW` in `packages/shared/src/leave.ts`) and count by year of
service from the start date. An approved leave shows on the attendance, and new leads skip whoever is away.

Payroll (`src/hr/payroll.service.ts`) works a month's salaries out from the approved salary, attendance, leave, advances
and the team's commission the CEO approved the month before. HR or Finance sends it, the payment approver answers, and it
is then booked and turned into payments in Accounting. Days after the cut are counted in the next payroll, and a later
correction of a paid day comes back as its own line. Tax and insurance figures are in `packages/shared/src/payroll.ts` and
need a look every January. Once payroll is set up, salaries and commission can't be paid by hand; that rule and the locks on
approved salaries are triggers in `apps/api/drizzle/0049_payroll_rules.sql`.

Joining and leaving (`src/hr/leaving.service.ts`) follows new people until they have a file, a salary, a login and a place,
and people on their way out until everything they hold is back. The days the labour law gives (10 to answer a resignation, 10
to take it back, 15 for a certificate) are in `packages/shared/src/leaving.ts`. The worker accepts a resignation nobody
answered and reminds HR on the last day. The payroll stops at the accepted last day and pays the unused leave there.

Hiring (`src/hr/hiring.service.ts`): a manager or HR asks for a job and the CEO opens it. Candidates come from HR or from an
employee who sends a friend, colleagues interview them, and the CEO approves the offer. When the candidate says yes, the
offer becomes an employee file with that salary and the CV, and the person appears under Joining and leaving. A phone number
is matched by its last ten digits, so nobody is entered twice and someone who worked here is brought back from their file.

The brokerage module (`apps/api/src/brokerage.module.ts`) depends only on the core (companies, org
tree, users, settings, notifications, clock), never on HR or Finance, so it can be sold on its own.
Every business table carries `company_id`; a company bought by an outside client is just another row.

## How the lead flow works

1. **Operations** checks the client's phone first. One client per phone number per company; an existing
   client gets a new *request* (lead), and Operations can send it to the salesman who already handles them.
2. The lead passes **every level**: Operations → sales manager → team leader → salesman. A sales manager
   can't skip the team leader with a new lead; once it is with a salesman they can switch it to another
   salesman in their unit. Only the GM, director and CEO move a lead to anyone. A turned-off login can't
   be handed a lead. Each hand-off restarts the **response clock** (15 minutes by default) for the new holder.
3. The salesman records one of 7 outcomes: Call back (needs a date and time), Interested, Meeting
   (needs a date, time and place), Not interested (needs a reason), Not reachable, Reservation/EOI, Done deal.
   Reservation and Done deal need the **first 5 pages of the developer contract** and go to **Finance**. A
   reservation that becomes a done deal is one sale: lists and dashboards show the done deal, with its reservation
   on it. If Finance cancels the done deal, the reservation stands again. Targets count clients, not clicks:
   one lead counts once per outcome per day (a meeting once per week). A callback with no new action
   within the clock minutes after its time counts as missed: the salesman, team leader, sales manager
   and GM are told.
4. If the clock runs out, the holder and everyone above them that the rules name (team leader, sales
   manager, director, GM, optionally CEO) get an alert with the client, request, holder, team and sales
   manager. A lead left in Operations always reaches the GM.
5. **Auto-switch** (off by default, per company): another salesman in the same team → another team
   under the same sales manager → another sales manager. Each move picks someone **at random** who hasn't
   had the lead. The team step tries `maxSalesmen` teammates (1 by default) before another team; if no
   later step is on, it goes through the whole team. Each move is logged as automatic; if nobody is left,
   that is logged too and the managers are told to move it by hand.
6. **Cold calls** sit in their own tab and are off the clock unless the rules turn it on.
7. **Meetings** remind the salesman one hour before. If no result is recorded two hours after the start,
   the salesman, team leader and sales manager are told. The next action asks if the meeting took place.
8. After three **Not reachable** attempts in a row, the team leader and sales manager are told and can
   recycle the lead.
9. **Someone leaves** (login turned off, moved to another team, or role removed): whoever does it picks
   who takes the open leads, their manager or the rest of the team. The hand-over and the change are one
   transaction, so no open lead is left with a person who can't sign in.
10. **Reservations end.** One holds for the days set in Rules (14 by default). Two days before the last day
   the salesman, team leader and Finance are told, and again once it is over, with the sales manager. Nothing
   is cancelled by itself: the team leader, the managers above them or Finance can extend it with a reason.
11. **A deal value more than 20% from the unit's list price** has to be confirmed before it is saved. The gap
   shows on the deal, for Finance and the managers too.
12. **Agenda** puts a day's callbacks and meetings in one list, late ones first: a salesman's own, or the
   team's for a manager. A lead also shows the **available units that match** its request.
13. Everything is written to `lead_events`, an append-only history the database refuses to edit or
   delete. Salesmen never see it; everyone above them does.

### Campaigns

Operations creates marketing campaigns (name, channel, project, dates, budget). A fresh lead must have one;
for a cold call it is optional. The lead's source follows the campaign's channel. The import file has a
Campaign column that must match an open campaign by name. Company insights shows leads, interested,
meetings, reservations, done deals and cost per campaign, and why clients said no.

A lead can say who **referred** the client: another client (by phone), an employee, or any other name. The import
file has a `referred_by` column for it. The CEO, GM, Operations and Admin can set or correct it, and salesmen
don't see it.

### How the clock stays cheap

Each hand-off schedules one delayed BullMQ job keyed by lead and hand-off number. Acting on the lead or
moving it removes the job, and a job that fires late checks the lead's `clock_seq` under a row lock, so it
does nothing if anything changed. Nothing scans the database on a loop. On start, the worker re-arms any
running clocks.

### Who sees what

Access follows the org chart and is applied on the server in every query (`AccessService`):
CEO, GM, director, operations and admin see the whole company; a sales manager sees their unit; a team
leader their team; a salesman only the leads they hold right now. Finance sees deals. The CEO can give
one person memberships in two companies; nobody else can.

### Importing units

Operations and management import a developer's price list (Excel or CSV) from **Inventory**, up to 5,000 units at a
time. The page first shows what would change. Units are matched by developer, project and code: new ones are added,
known ones are updated, empty cells change nothing, and a unit held by a live deal keeps its status. Rows that can't
be read are listed by their Excel row number, and the rest still go in.

### Performance

Each action bumps one counter in `performance_daily` for that salesman and day. Teams, units and the
company are sums of those rows. Targets default to 10 interested a day and 5 meetings a week per
salesman, add up by headcount, and can be overridden per person.

### People and teams (admin)

The CEO, the GM and admins manage people from **People and teams**:

- **People**: add a login straight into a team or unit, edit details, set a new password (signs them
  out everywhere), turn a login off or on, move someone to another team or role, and give them more
  than one role. Only the CEO can give someone a role in a second company.
- **Org chart**: a drawn chart of the company, one box per unit with its head (GM, director, sales manager,
  team leader) and head count, joined by lines. A sales unit's teams stack in a column so the chart stays
  narrow. Pick a box to see everyone in it, add a department, sales unit or team under it, rename it, or
  remove it while it is empty and no lead has passed through it, so history stays whole.
- **Companies** (CEO only): add a group company and switch into it to build its chart and add its GM.
- **Changes** (CEO and GM): who changed what and when, with old and new values: logins, passwords (never the password
  itself), roles, the org chart, rules and targets. Each line is written to `audit_events` in the same transaction as the
  change, by `logAudit` in `apps/api/src/audit/audit.ts`; a new admin action must call it too. A login shared by two
  companies shows in both. Finance keeps its own History.

## Run it locally

Needs Node 22+, pnpm 10, and Postgres 16 + Redis 7 (`docker compose up -d` starts both).

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
pnpm build
pnpm db:migrate
pnpm db:seed                     # the group's sectors and companies, demo people and logins (password: nova-demo-2026),
                                 # and three weeks of leads, actions, alerts and deals (SEED_ACTIVITY=false skips that)
pnpm --filter @nova/api start    # API on :4000, with the timer worker in-process (RUN_WORKER=true)
pnpm --filter @nova/web dev      # web on http://localhost:3000, proxies /api to :4000
```

Demo logins (all `@nova.test`): `admin` (super admin, sees every company), `ceo`, `gm`, `director`, `ops`, `finance`, `hr`, `omar` and `nadia` (sales
managers), `mahmoud`, `hady`, `tarek` (team leaders), `youssef`, `mona`, `ahmed.samir`, `rania`,
`karim`, `dina`, `sherif`, `hana` (salesmen).

## Commands

| Command | Does |
| --- | --- |
| `pnpm build` / `pnpm typecheck` / `pnpm test` | Everything, through Turborepo (what CI runs) |
| `pnpm db:generate` | After editing a file in `apps/api/src/database/schema/`, writes a new SQL migration |
| `pnpm db:migrate` | Applies pending migrations to `DATABASE_URL` |
| `pnpm --filter @nova/api db:backup now` | Backs up `DATABASE_URL` and checks it restores (needs `pg_dump`); see [docs/backups.md](docs/backups.md) |

API tests are end-to-end against a real Postgres and Redis (`DATABASE_URL` defaults to
`postgres://nova:nova@localhost:5432/nova_test`, Redis db 15). They cover the whole chain, access
rules, the 5-page contract rule, alerts, auto-switch, the real queue and worker, and the append-only
history.

## Deploy (Railway)

One Railway project, these services, all from this repo:

| Service | Config file | Notes |
| --- | --- | --- |
| Postgres, Redis | Railway databases | |
| `api` | `apps/api/railway.json` | Runs migrations before each deploy. Private only. Variables: `DATABASE_URL`, `REDIS_URL`, `APP_SECRET`, `STORAGE_DRIVER=s3`, `S3_*` from the storage bucket, `PORT=4000`, `NODE_ENV=production` |
| `worker` | `apps/api/railway.worker.json` | Same image, runs `dist/worker.js`. Same variables as `api`. Waits for the API's migrations before its jobs start |
| `web` | `apps/web/railway.json` | Public domain. Caddy serves the Angular build and forwards `/api`. Variables: `API_URL=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:4000`, `PORT=8080` |
| Bucket | Railway storage | Private contract pages, opened through 5-minute signed links |

The browser only talks to `web`; it forwards `/api` (and the Socket.IO connection) to `api` over the
private network, so the login cookie stays first-party and there is no CORS to manage.

## Security notes

- Passwords hashed with Argon2id; 5 wrong attempts lock the account for 15 minutes; per-IP login limit.
- Sessions are server-side, behind an httpOnly SameSite cookie (bearer token for mobile), sliding 7 days and never
  over 30 (`SESSION_MAX_DAYS`). Signing out, a password reset or turning a login off also cuts its live alert connections at once.
- Every query is scoped by company and by the caller's place in the org chart.
- Lead history and the record of admin changes are append-only at the database level.
- Contract files are private and only reachable through short-lived signed links, for people who can see the deal.

## Backups and error tracking

- The worker backs up the database daily and proves each backup by restoring it into a scratch database. It also keeps a second copy of every contract page, in a separate bucket: [docs/backups.md](docs/backups.md).
- Unexpected errors in the API, worker and web app go to Sentry when `SENTRY_DSN` is set on `api`, `worker` and `web`. Without it nothing is
  sent. Reports carry ids only: request bodies, cookies, addresses' query strings, query values, emails and phone numbers are removed first.

## Not in this release yet

- Two-factor login for managers.
- Mobile app and push notifications.
- The full Finance cycle after a deal is sent (Finance can move a deal through Sent, In review, Collected, Cancelled).
