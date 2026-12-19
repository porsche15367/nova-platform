# Sales module bug report, round 1

Build tested: `main` @ c9da2ff · Date: 2026-12-19 · Plan: [sales-test-plan.md](sales-test-plan.md)

## Summary

- **API suite** (`apps/api/test/qa-sales.test.ts`, real Postgres, Redis and BullMQ worker): 56 cases, **44 pass, 12 fail** (updated after Ahmed's answers: bug 6 is now two tests, and bug 11 is new).
- **Browser checks** (Angular app on the same commit, run locally with the demo data, 8 roles): every nav page
  for every role loads with no script errors and no failed API calls; URL guards, sign-out, Arabic RTL, dark mode
  (kept after reload), live alerts and phone width all work. 2 small UI bugs.
- **Staging was not reached**: the test container's network does not allow the staging host, so the same
  commit was run locally instead.

What works well: the full Ops > SM > TL > salesman chain with logging at each step; all 7 actions and their
inputs; the 5-page contract rule and the hand-off to Finance; callback reminders; the no-action alert at
every level with the right people and the lead details; with a real 1-minute clock the alert fired 60 s
after each hand-off (within 3 s), and the auto-switch went salesman > other team (Hady) > other sales manager
(Nadia), each step logged as automatic; stale jobs do nothing; clocks are re-armed after a restart;
cold calls stay off the clock; salesmen never get history; each role sees only its own scope.

## Bugs

| # | Severity | Title | Test |
| --- | --- | --- | --- |
| 1 | High | A salesman (or Finance) can look up any phone number and see the client and who handles them | IN-08 |
| 2 | High | Repeating an action on the same lead counts again toward targets | AC-16 |
| 3 | High | A lead can be handed to someone whose login is turned off | LC-08 |
| 4 | Medium | A sales manager can skip the team leader and send a lead straight to a salesman | LC-04 |
| 5 | Medium | Team leaders and sales managers can change anyone's personal targets | VS-10 |
| 6 | Medium | Auto-switch tries only one teammate and always the least loaded; should be a configurable number, picked at random | AS-10, AS-11 |
| 7 | Medium | When auto-switch finds nobody, nothing is logged and nobody is told | AS-08 |
| 8 | Medium | Bulk import rejects the whole sheet when one row is invalid | IN-10 |
| 9 | Low | Arabic: count and percentage run together in "Leads by source" | UI-03 |
| 10 | Low | After saving an action, the salesman sees no confirmation | AC-17 |
| 11 | High | A missed callback alerts nobody above the salesman | CB-01 |

### 1. A salesman (or Finance) can look up any phone number and see the client and who handles them — High

- **Steps:** sign in as `karim@nova.test` (salesman). `GET /api/leads/check-phone?phone=01001234567` for a client Karim does not hold.
- **Expected:** 403. Only the roles that add leads (Operations, GM, Director, Admin, SM, TL, CEO) can check phones.
- **Actual:** 200 with the client's name and phone and every request: status, salesman, team and sales manager. Same for `finance@nova.test`.
- **Where:** `LeadsController.check` / `LeadsService.checkPhone` have no role check.

### 2. Repeating an action on the same lead counts again toward targets — High

- **Steps:** a lead held by Rania. Record "Interested" on it 10 times. Open `GET /api/performance/me`.
- **Expected:** 1 interested today. Targets are 10 interested *clients* a day, so one lead counts once per outcome (per day for Interested, per week for Meeting).
- **Actual:** 10 interested today: one lead meets the whole daily target, and the team, unit and company totals go up by 10 too.
- **Where:** `PerformanceService.recordAction` bumps a counter on every action.

### 3. A lead can be handed to someone whose login is turned off — High

- **Steps:** GM turns off Rania's login. Mahmoud (TL Team 3) sends a lead to Rania with `POST /api/leads/:id/assign`.
- **Expected:** 400. Nobody can work a lead that sits with a turned-off login.
- **Actual:** 201. The lead goes to Rania, her 15-minute clock starts, and the alerts go to someone who can't sign in. (The Move list in the UI hides her, but the API accepts it.)
- **Where:** `OrgService.position` checks the membership is active but not `users.is_active`.

### 4. A sales manager can skip the team leader and send a lead straight to a salesman — Medium

- **Steps:** Ops sends a lead to Omar. Omar sends it to Youssef (a salesman).
- **Expected:** refused, or only through a deliberate "skip" with a reason. The requirement is that the lead passes every level so the team leader can choose the salesman.
- **Actual:** 201, logged as a normal routing step. The SM's Move list offers salesmen too.
- **Confirmed by Ahmed:** leads must pass every level. Only the top (GM) moves a lead anywhere.

### 5. Team leaders and sales managers can change anyone's personal targets — Medium

- **Steps:** Hady (TL Team 1) sends `PUT /api/settings/targets` for Youssef (Team 3) with 0 / 0. Nadia (SM) does the same for Karim (Omar's unit).
- **Expected:** 403. A TL sets targets only for their own salesmen; an SM only inside their unit.
- **Actual:** 200 both times. The same goes for `DELETE /api/settings/targets/:userId`, and `GET /api/settings/targets` lists every override in the company.

### 6. Auto-switch tries only one teammate, and always the least loaded — Medium

Ahmed's rule: the number of teammates tried before moving to another team is **configurable**, and the teammate is picked **at random**.

- **Settings the tests expect:** `rules.autoSwitch.sameTeam.maxSalesmen` (whole number, at least 1, default 1), also on the Rules screen.
- **AS-10 steps:** same team on, with `maxSalesmen: 2`, and another team on. A lead with Youssef runs out of time, then the next holder also runs out.
- **Expected:** a second teammate, picked at random and not tried before, gets it. Only after 2 teammates does it go to another team's leader.
- **Actual:** it goes to another team after one teammate (there's no such setting). With only "same team" on, nothing more happens.
- **AS-11 steps:** Ahmed Samir and Mona each hold 15 open leads, and Rania holds none. 10 leads with Youssef run out of time.
- **Expected:** a random teammate, so some leads go to Ahmed Samir or Mona.
- **Actual:** all 10 go to Rania, because `pickTarget` always picks the least loaded.

### 7. When auto-switch finds nobody, nothing is logged and nobody is told — Medium

- **Steps:** Team 1 has Karim and Dina. Turn off Dina's login. A lead with Karim runs out of time with "same team" on.
- **Expected:** a history entry and an alert to the TL, SM and GM saying the lead could not be switched and needs a manual move.
- **Actual:** the job returns `nobody`. The last history entry stays `CLOCK_EXPIRED`, no alert is sent, and the lead stays with the idle salesman.

### 8. Bulk import rejects the whole sheet when one row is invalid — Medium

- **Steps:** `POST /api/leads/bulk` with 3 rows where row 2 has the phone `0101`.
- **Expected:** rows 1 and 3 are added; row 2 is reported with its error (the service already returns per-row results).
- **Actual:** 400 for the whole request, so nothing is added. One typo in a 500-row sheet blocks the whole import.
- **Where:** the `rows: z.array(createSchema)` check in `LeadsController.bulk` runs before the per-row handling.

### 9. Arabic: count and percentage run together in "Leads by source" — Low

- **Steps:** switch to Arabic, open the SM unit page or GM Company insights, look at "Leads by source this month".
- **Expected:** "1 · 100%" or two separate cells.
- **Actual:** it reads "1100%" and "00%", because the space between the number and the percentage disappears in right-to-left text. English is fine.

### 10. After saving an action, the salesman sees no confirmation — Low

- **Steps:** as Youssef on My leads, record a Done deal with 5 pages and Save.
- **Expected:** a clear "Saved, sent to Finance" message.
- **Actual:** the deal saves (checked in the database), but the next lead is selected right away and the success message is never seen.

### 11. A missed callback alerts nobody above the salesman — High

Ahmed's rule: if a callback is missed, the team leader, the sales manager and the GM are alerted too.

- **What the test expects:** when a Call back's time comes and the salesman records no new action within the clock minutes (15 by default), the salesman, TL, SM and GM each get one alert of type `CALLBACK_MISSED` with the lead details, and it is logged in history. A callback the salesman acted on alerts nobody.
- **Steps (CB-01, real worker, 1-minute clock):** Mona sets a callback 5 s ahead and does nothing. Rania sets one too and records Interested after it is due.
- **Expected:** after about 65 s, Mona, Mahmoud, Omar and the GM have the alert for Mona's lead and none for Rania's.
- **Actual:** only the "Callback due" reminder to the salesman exists. Nobody is alerted that it was missed.

## Answered by Ahmed

1. The 15-minute clock does **not** pause outside working hours. It stays as it is.
2. Missed callbacks also alert the TL, SM and GM (bug 11).
3. Bug 4 is a bug. Bug 6: the number of teammates is configurable and the pick is random.

## How to re-run

```bash
docker compose up -d            # or local Postgres 16 + Redis 7
pnpm install && pnpm --filter @nova/shared build
cd apps/api && npx vitest run test/qa-sales.test.ts          # ~6 min, includes the real-timer runs
npx vitest run test/qa-sales.test.ts -t "^(?!.*Real queue)"  # fast cases only, ~5 s
```
