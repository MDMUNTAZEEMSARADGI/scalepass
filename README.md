# ScalePass

Pick up to four seats, hold them for five minutes, then confirm or release them. This local demo uses React, Redux Toolkit, RTK Query, Express and PostgreSQL. Confirming saves a booking without taking payment.

## Start here · Temporary seat holds

A selection stays in the browser until you click **Hold & review**. PostgreSQL then protects the whole group while you decide. The timer is a display of the deadline. PostgreSQL makes the final decision.

### 1. Prepare the database

Use Node.js 24, npm and Docker Desktop with Linux containers. Run these commands in PowerShell at the repository root. On a fresh checkout run `npm.cmd ci` first. No new npm packages are required for this lesson.

```powershell
Set-Location "$HOME\Documents\Projects\scalepass"
docker desktop start
npm.cmd run db:up
npm.cmd run db:setup
docker compose ps
docker compose exec -T db psql -U scalepass -d scalepass -c "\d booked_seats"
```

Skip the first two lines if you are already in the project and Docker is running. Expect a healthy database on port 55432. Setup runs the [original schema](apps/api/db/001-bookings.sql) and [hold migration](apps/api/db/002-seat-holds.sql). It preserves existing bookings. Look for `hold_token` and `hold_until` on the seat table.

### 2. Run a short countdown

If the dev servers are running, stop them with Ctrl+C in their terminal before restarting. This override lasts for the current PowerShell session. The API reads it at startup.

```powershell
$env:SCALEPASS_HOLD_SECONDS = '15'
npm.cmd run dev
```

Open [ScalePass](http://127.0.0.1:5173/) in two tabs. Use the same event in both. If D1 or D2 is sold, substitute any two free seats. The map checks for changes every five seconds. Refresh the **other** tab if you want to check sooner.

### 3. Test the feature in two tabs

| Test | Steps | Expected result |
| --- | --- | --- |
| Selection | Select D1 in tab A without opening review. | D1 is still available to tab B. |
| Hold | Click **Hold & review** in A. | A shows a countdown. B shows D1 in amber and disables it after the next refresh. |
| Release | Click **Release seats** in A before time runs out. | D1 becomes available in B. Closing the dialog with × or Escape also requests release. |
| Expiry | Hold D1 again and let the timer finish. | A shows **Hold expired**. B can hold D1 again. |
| Competing groups | Select D1 in A and D1 plus D2 in B before either tab starts a hold. Click **Hold & review** in A, then in B. | A gets the hold. B gets a conflict and D2 remains free. Release A's hold. |
| Confirm | Hold D1 and click **Confirm booking** before expiry. | A receives a booking ID. D1 stays grey and sold after the deadline. **This step saves a booking.** |

**Restore five minutes.** Stop the dev servers with Ctrl+C, then run these lines in the same terminal. The allowed duration is 1–3600 seconds. Existing holds keep their original deadline.

```powershell
Remove-Item Env:SCALEPASS_HOLD_SECONDS -ErrorAction SilentlyContinue
npm.cmd run dev
```

### 4. Run repeatable checks

Use a second PowerShell terminal at the repository root. Start PostgreSQL first. The tests launch their own API servers, work in temporary database schemas and leave demo seats unchanged.

```powershell
npm.cmd run test:holds
npm.cmd run test:race
npm.cmd test
npm.cmd run build
git diff --check
```

Expect one competing hold to return 201 and the other 409. The [hold tests](apps/api/src/holds.test.ts) also cover group rollback, release versus confirmation, token mismatch, replay and expiry. They move a test deadline into the past so you do not need to wait. The [original race test](apps/api/src/race.test.ts) still checks direct bookings.

### 5. Inspect PostgreSQL while a hold is active

Run this from the second terminal while the countdown is visible. The query leaves the private token out of the output.

```powershell
docker compose exec -T db psql -U scalepass -d scalepass -c "SELECT event_id, seat_id, hold_until, ceil(extract(epoch FROM hold_until - now())) AS seconds_left FROM booked_seats WHERE hold_until > now() ORDER BY event_id, seat_id;"
```

Run it again after release, expiry or confirmation. The hold should disappear from this **active** list. An expired row can remain in storage until the next claim replaces it. There is at most one row for each event and seat pair.

## How it works

1. [Redux](apps/web/src/booking.ts) stores the draft. [RTK Query](apps/web/src/eventsApi.ts) sends the selected seats and refreshes the map.
2. [Express](apps/api/src/app.ts) checks the event, seat format, duplicates and four-seat limit. [claimSeats](apps/api/src/bookings.ts) inserts rows in seat order. On a duplicate key, PostgreSQL only replaces an expired hold. If one seat fails, the entire group rolls back.
3. A successful hold returns a private random token and one database deadline. The transaction ends immediately. The [countdown](apps/web/src/HoldDialog.tsx) uses the difference between server time and expiry. No database connection stays open during the countdown.
4. Confirmation locks matching rows, checks the deadline and exact seat set, then converts the hold into one booking. Releasing uses the token so an old request cannot remove another customer's hold.

| Seat state | Database representation |
| --- | --- |
| Available | No row, or the deadline has passed |
| Held | Token present and deadline in the future |
| Sold | Row with no token or deadline, including the demo's pre-sold seats |

See the [PowerShell API walkthrough](docs/seat-holds.md) for request bodies and status codes. The [PostgreSQL lab](docs/postgresql.md) covers installation, Docker, SQL and troubleshooting.

## Demo limits

Keep this app local. There is no login, payment, cancellation of confirmed bookings or protection against a customer creating many separate holds. Anyone with a hold token can use it. Refreshing or closing the holding tab loses its in-memory token, and the hold then expires automatically. A lost confirmation response can leave a saved booking. Check the database before retrying.

Stop the app with Ctrl+C. Use `docker compose stop db` to stop PostgreSQL and keep the data.
