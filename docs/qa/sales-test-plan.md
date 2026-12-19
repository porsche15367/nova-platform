# Sales module test plan

Owner: QA · Module: brokerage (sales) · Build: `main` @ c9da2ff · Date: 2026-12-19

This plan is re-run after every module change. Cases marked **[auto]** are automated in
`apps/api/test/qa-sales.test.ts` (API, real Postgres + Redis + BullMQ worker). Cases marked **[ui]** are run in a
browser against the Angular web app with the demo data (`pnpm db:seed`, password `nova-demo-2026`).
Cases marked **[manual]** need a person or a device.

Demo org used in the cases:

| Role | Login (`@nova.test`) | Place |
| --- | --- | --- |
| CEO | ceo | Group |
| GM | gm | Nova Properties (also GM of a second company) |
| Director | director | Sales department |
| Operations | ops | Operations |
| Finance | finance | Finance |
| Sales managers | omar (Teams 1 and 3), nadia (Team 5) | Sales units |
| Team leaders | hady (Team 1), mahmoud (Team 3), tarek (Team 5) | Teams |
| Salesmen | youssef, ahmed.samir, mona, rania (Team 3); karim, dina (Team 1); sherif, hana (Team 5) | Teams |

Severity scale used in the bug report: **Critical** (breaks the core flow or leaks data across roles),
**High** (a business rule is wrong or missing), **Medium** (wrong in some cases or easy to misuse),
**Low** (cosmetic or minor).

---

## 1. Intake (Operations)

| ID | Case | Expected | How |
| --- | --- | --- | --- |
| IN-01 | Ops adds a lead with name, phone, source, project, budget, developer, type, rooms, bathrooms | Lead created in stage OPERATIONS, held by Ops, `CREATED` event logged, 15-min clock running | [auto] |
| IN-02 | Required fields missing (no phone, no name, no source) | 400 with a clear message | [auto] |
| IN-03 | Budget "from" higher than "to" | 400 | [auto] |
| IN-04 | Same phone in another format (`+20 100…`, `0100…`, Arabic digits) | Recognised as the same client; no second client row | [auto] |
| IN-05 | Existing client, new request (e.g. villa after apartment) | One client, two requests, each with its own history and holder | [auto] |
| IN-06 | Existing client, "send to the same salesman" | New request goes straight to that salesman, logged as ROUTE with the reason | [auto] |
| IN-07 | "Send to the same salesman" with a salesman who doesn't handle that client | 400 | [auto] |
| IN-08 | Phone check by a role that doesn't add leads (salesman, finance) | Refused; a salesman must not be able to look up any client and see who handles them | [auto] |
| IN-09 | Salesman or Finance tries to add a lead | 403 | [auto] |
| IN-10 | Bulk add of rows with one bad row | Good rows created, bad row reported with its row number | [auto] |
| IN-11 | Cold call added (kind COLD) | No clock; shows in salesman's Cold calls tab | [auto] [ui] |
| IN-12 | Intake screen: phone check, existing client panel, add, bulk upload | Every button works and shows its result | [ui] |

## 2. Lead lifecycle and routing

| ID | Case | Expected | How |
| --- | --- | --- | --- |
| LC-01 | Ops → SM → TL → salesman | Stage, holder, team, TL and SM filled at each step; `ASSIGNED` logged at each step | [auto] |
| LC-02 | Each hand-off restarts the clock for the new holder | New deadline = now + clockMinutes, clock number bumps, old job removed | [auto] |
| LC-03 | Ops can only send to a sales manager | Ops → TL or salesman refused | [auto] |
| LC-04 | The lead passes every level: SM sends to a TL, TL to a salesman | SM → salesman directly (skipping the TL) should be refused, or at least be a deliberate, logged exception | [auto] |
| LC-05 | SM cannot route to a team outside their unit; TL cannot route outside their team | 403 | [auto] |
| LC-06 | GM / Director / CEO can move any lead to anyone in the company | Allowed, needs a reason when moving sideways, logged as `MOVED` | [auto] |
| LC-07 | Manager moves a lead away from an idle salesman | Needs a reason; old salesman told; new salesman's clock starts; old salesman loses access | [auto] |
| LC-08 | Assign to a person whose login is turned off | Refused | [auto] |
| LC-09 | Assign to someone in another company | Refused | [auto] |
| LC-10 | Recycle a Not interested / Not reachable lead to another salesman | Allowed for TL, SM, GM; status reset to NEW; logged `RECYCLED` | [auto] |
| LC-11 | Recycle a lead in another status, or by a salesman | Refused | [auto] |

## 3. Salesman actions (7 outcomes)

| ID | Case | Expected | How |
| --- | --- | --- | --- |
| AC-01..07 | Record each of Call back, Interested, Meeting, Not interested, Not reachable, Reservation/EOI, Done deal | Saved, status updated, `ACTION` logged, performance counter bumped | [auto] |
| AC-08 | Call back with no date/time | 400 | [auto] |
| AC-09 | Call back in the past | 400 | [auto] |
| AC-10 | Call back reminder | At the chosen time the salesman gets a "Callback due" alert, logged in history | [auto] |
| CB-01 | Callback missed (no new action within the clock minutes after its time) | Salesman, TL, SM and GM each get a `CALLBACK_MISSED` alert with the lead details, and it is logged | [auto] |
| CB-02 | Callback acted on in time | No missed alert | [auto] |
| AC-11 | Reservation / Done deal with 0–4 contract pages | 400 | [auto] |
| AC-12 | Deal with pages uploaded by someone else, or pages already used on another deal | 400 | [auto] |
| AC-13 | Deal with 5 pages, unit and value | Deal created, status SENT_TO_FINANCE, Finance + TL + SM notified, pages viewable by Finance | [auto] |
| AC-14 | Non-holder (other salesman, TL, SM) records an action | 403 | [auto] |
| AC-15 | First action stops the clock; later actions don't restart it | No expiry after the first action | [auto] |
| AC-16 | Repeating the same action on the same lead | Must not inflate performance (10 "Interested" on one lead ≠ 10 interested clients) | [auto] |
| AC-17 | Action screen: each of the 7 buttons, date/time pickers, 5 page uploads, Save | Save disabled until inputs are complete; success message; form resets | [ui] |

## 4. No-action timer and alerts

| ID | Case | Expected | How |
| --- | --- | --- | --- |
| TM-01 | Clock length comes from the rules (default 15 min, set to 1 min for the test) | Expiry job delay equals the setting | [auto] |
| TM-02 | Real queue + worker, 1-minute clock, no action | Alert fires at ~60 s (not before), once | [auto] |
| TM-03 | Action before the deadline | No alert | [auto] |
| TM-04 | Expiry at SALESMAN stage | Salesman, TL, SM, Director, GM alerted; nobody outside the chain | [auto] |
| TM-05 | Expiry at TEAM_LEADER stage | TL, SM, Director, GM alerted | [auto] |
| TM-06 | Expiry at SALES_MANAGER stage | SM, Director, GM alerted | [auto] |
| TM-07 | Expiry at OPERATIONS stage | Ops holder + GM (always) + Director | [auto] |
| TM-08 | Alert content | Client, request, holder, team, sales manager, minutes | [auto] |
| TM-09 | Alert roles configurable (add CEO, remove Director) | Recipients follow the rules | [auto] |
| TM-10 | Stale / duplicate job | Does nothing, alert sent only once | [auto] |
| TM-11 | Worker restart with running clocks | Clocks re-armed | [auto] |
| TM-12 | Live in-app alert (socket) and the bell count | Alert appears without reload | [ui] |
| TM-13 | The clock runs around the clock (no pause outside working hours), confirmed by Ahmed | Covered by TM-02 (no working-hours logic) | [auto] |

## 5. Auto-switch

| ID | Case | Expected | How |
| --- | --- | --- | --- |
| AS-01 | Off by default | No switch after expiry | [auto] |
| AS-02 | Same team on: idle salesman → another salesman in the same team, least loaded first | Logged `AUTO_SWITCHED` with no actor and level 1; new clock | [auto] |
| AS-03 | Still idle: → another team under the same SM (its TL) | Level 2 | [auto] |
| AS-04 | Still idle: → another sales manager | Level 3 | [auto] |
| AS-05 | Full chain with real worker and short timers | Salesman → salesman → other team → other SM, each logged, each with its own clock | [auto] |
| AS-06 | Never switches to someone already tried, to a turned-off login, or to another company | | [auto] |
| AS-07 | Action taken between expiry and switch | Switch cancelled | [auto] |
| AS-08 | Nobody available at a level | Falls through to the next enabled level; logs/alerts if nobody at all | [auto] |
| AS-09 | People told: new holder, old holder, chain | | [auto] |
| AS-10 | Teammates tried before another team = `autoSwitch.sameTeam.maxSalesmen` (configurable) | e.g. 2: two teammates, then another team | [auto] |
| AS-11 | Teammate picked at random among untried, active teammates | Not always the least loaded | [auto] |

## 6. Fresh leads vs cold calls

| ID | Case | Expected | How |
| --- | --- | --- | --- |
| FC-01 | Cold call routed down to a salesman | No clock at any level | [auto] |
| FC-02 | Rules: cold calls use clock = on | Cold calls get the clock on their next hand-off | [auto] |
| FC-03 | Salesman screen has Fresh and Cold tabs with counts | Counts match the list | [ui] |

## 7. History and visibility

| ID | Case | Expected | How |
| --- | --- | --- | --- |
| VS-01 | Salesman opens own lead | No history returned (API returns `history: null`) and no history on screen | [auto] [ui] |
| VS-02 | TL, SM, Director, GM, CEO open the lead | Full history from creation to last action | [auto] |
| VS-03 | Salesman lists leads | Only the leads they hold now | [auto] |
| VS-04 | Salesman opens another salesman's lead by id | 404 | [auto] |
| VS-05 | TL sees only their team; SM only their unit | Lists and detail | [auto] |
| VS-06 | GM sees own company only; switching company shows the other company only if they belong to it | | [auto] |
| VS-07 | Finance sees deals, not leads or history | | [auto] |
| VS-08 | Deals list: salesman only own, TL team, SM unit, GM company | | [auto] |
| VS-09 | Dashboards: TL own team only; SM own unit and its teams; GM/Director company; CEO all companies | 403 outside scope | [auto] |
| VS-10 | Personal targets: TL only for own salesmen, SM only for own unit | | [auto] |
| VS-11 | History cannot be edited or deleted in the database | | [auto] |
| VS-12 | Notifications: a user sees only their own | | [auto] |
| VS-13 | Contract page link only for people who can see the deal | | [auto] |

## 8. Targets and dashboards

| ID | Case | Expected | How |
| --- | --- | --- | --- |
| PF-01 | Defaults 10 interested/day, 5 meetings/week per salesman | | [auto] |
| PF-02 | Team target = sum of its salesmen; unit = sum of its teams; company = sum of units | | [auto] |
| PF-03 | Personal override changes the roll-ups | | [auto] |
| PF-04 | Actions show in today / week / month for the salesman, team, unit, company | | [auto] |
| PF-05 | Response time average | | [auto] |
| PF-06 | Salesman's own performance page and team rank | | [ui] |
| PF-07 | TL, SM, GM, CEO dashboards render and drill down | | [ui] |

## 9. Screens, language and theme

| ID | Case | Expected | How |
| --- | --- | --- | --- |
| UI-01 | Every nav item for every role opens a page without errors | No console errors, no failed API calls | [ui] |
| UI-02 | A role can't open another role's page by URL | Redirected | [ui] |
| UI-03 | Arabic switch | Whole UI right to left, all labels translated (no raw keys) | [ui] |
| UI-04 | Dark mode switch, remembered after reload | | [ui] |
| UI-05 | Sign out | Back to login, session gone | [ui] |
| UI-06 | Admin: People and teams, Org chart, Companies buttons | Each opens and saves | [ui] |
| UI-07 | Rules page saves and the API uses the new values | | [ui] |
| UI-08 | Mobile width | Layout usable | [ui] |
