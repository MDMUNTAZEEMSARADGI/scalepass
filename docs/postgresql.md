# PostgreSQL lab · Two customers, one seat

The quickest check is **Step 1**, followed by **Step 5**. Steps 2 and 3 explain how the working environment was created. All shell blocks use PowerShell unless marked SQL.

## 1. Check your current setup

Open PowerShell in the ScalePass folder. On the original Windows machine, run the following.

```powershell
Set-Location "$HOME\Documents\Projects\scalepass"
git status --short --branch
node --version
npm.cmd --version
docker desktop status
docker compose version
docker compose ps
docker compose port db 5432
docker compose exec -T db pg_isready -U scalepass -d scalepass
```

Look for a healthy `db` service, `127.0.0.1:55432` and `accepting connections`. If the container is stopped, use Step 3. If Node says no version is active, see Step 8.

### Where is PostgreSQL?

Docker Desktop runs the PostgreSQL server in a Linux container on this PC. Windows runs Node.js and the browser. The PostgreSQL terminal client, `psql`, is already inside the container. You can run every database check below without a separate Windows installation of PostgreSQL or pgAdmin.

```text
Browser 127.0.0.1:5173
  → Vite forwards /api to Express on 127.0.0.1:4000
  → Node's pg driver connects to 127.0.0.1:55432
  → Docker forwards that port to PostgreSQL on port 5432
  → PostgreSQL writes to the scalepass_pgdata volume
```

| Connection setting | Local demo value |
| --- | --- |
| Docker image | `postgres:17-alpine` (17.12 when checked) |
| Compose service / container | `db` / `scalepass-db-1` |
| Windows host / port | `127.0.0.1` / `55432` |
| Database / username | `scalepass` / `scalepass` |
| Local development password | `scalepass_local` |
| Storage | `scalepass_pgdata`, mounted at `/var/lib/postgresql/data` |

Use the Windows host and port in a desktop database client. The credentials in [compose.yaml](../compose.yaml) are for this loopback-only demo. Do not reuse them in production. The API and tests use [database.ts](../apps/api/src/database.ts). If you set `SCALEPASS_DATABASE_URL`, the scripts target that database instead. Only use a dedicated development database where you can create schemas.

## 2. What was installed?

Docker Desktop and Node.js were already installed. To check for a separate native Windows install, run these optional commands.

```powershell
Get-Command psql,pg_ctl -ErrorAction SilentlyContinue
Get-Service -Name '*postgres*' -ErrorAction SilentlyContinue
Test-Path 'C:\Program Files\PostgreSQL'
```

On this machine the first two checks returned no matches and the last returned `False`. That does not affect the Docker instance.

These are the **one-time commands used to add dependencies** to the API workspace. You can skip them because the versions are recorded in package.json and package-lock.json.

```powershell
npm.cmd install -w @scalepass/api pg@8 --no-audit --no-fund
npm.cmd install -D -w @scalepass/api @types/pg@8 --no-audit --no-fund
```

- `pg` is the Node.js PostgreSQL driver. It provides a connection pool and runs SQL.
- `@types/pg` supplies TypeScript definitions during development.
- `-w` targets the API workspace. `-D` records a development dependency.
- On a fresh checkout use `npm.cmd ci` once at the root to install all locked dependencies. To inspect the installed versions, run `npm.cmd ls -w @scalepass/api pg @types/pg`.

## 3. Start PostgreSQL and prepare the tables

```powershell
docker desktop start --timeout 100
docker version
npm.cmd run services:up
npm.cmd run db:setup
```

1. Skip the first line if Docker Desktop is already running. The server section of `docker version` confirms the engine is reachable.
2. The script runs `docker compose up -d --wait db redis`. Compose reads [compose.yaml](../compose.yaml), downloads missing images and creates a named PostgreSQL volume. Both services run in the background. The command waits for their health checks. `npm.cmd run db:up` starts PostgreSQL alone.
3. The image initializes the user and database on an empty volume. [setup.ts](../apps/api/src/setup.ts) runs [001-bookings.sql](../apps/api/db/001-bookings.sql) and [002-seat-holds.sql](../apps/api/db/002-seat-holds.sql). Expect `ScalePass tables and demo events are ready.` Running it again preserves existing bookings.

Check the server, tables, primary key and storage.

```powershell
docker compose exec -T db psql -U scalepass -d scalepass -c "SELECT current_database(), current_user, current_setting('server_version');"
docker compose exec -T db psql -U scalepass -d scalepass -c "\dt"
docker compose exec -T db psql -U scalepass -d scalepass -c "\d booked_seats"
docker volume inspect scalepass_pgdata --format '{{.Name}}'
```

`exec` runs a command inside the container. `-T` is useful for one-off commands, `-U` sets the user, `-d` selects the database and `-c` executes one command. Look for three tables.

| Table | Contents |
| --- | --- |
| events | Three events, start times, venues and ticket prices |
| bookings | One row per successful confirmation with the price per seat at booking time |
| booked_seats | One row per sold or held seat at an event. Sold seats have a null hold token. The initial 38 sample seats also have a null booking ID. |

## 4. Start the app and check the API

In one terminal run `npm.cmd run dev` unless the app is already running. Open [ScalePass](http://127.0.0.1:5173/). Use a second PowerShell terminal in the same folder for these checks.

```powershell
$api = 'http://127.0.0.1:4000/api'
(Invoke-RestMethod "$api/events") | Select-Object id, name, priceInRupees, unavailable
$body = @{ eventId = 'sundown'; seats = @('D1', 'D2') } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$api/bookings/validate" -ContentType 'application/json' -Body $body
```

Expect ₹2,400 if both seats are available. This validation endpoint is read-only. The browser now uses the [temporary hold endpoint](seat-holds.md) for **Hold & review**. If you get a conflict, pick other seats.

**Optional write.** This next command saves a real row in the local demo database. Run it only when you want to book the seats you just reviewed. You can also click **Confirm booking** in the browser.

```powershell
Invoke-RestMethod -Method Post -Uri "$api/bookings" -ContentType 'application/json' -Body $body
```

The first successful confirmation returns a booking ID and HTTP 201. Repeating the same request returns HTTP 409. PowerShell reports that conflict as an error. No payment is involved.

## 5. Reproduce a race without changing demo data

```powershell
npm.cmd run test:race
npm.cmd test
npm.cmd run build
```

The API test harness needs PostgreSQL and Redis. It starts temporary API servers on free ports and creates randomly named PostgreSQL schemas and expiring Redis keys. A schema is a separate namespace for tables. The tests remove their own schemas when finished. They do not clear the public tables.

Expected diagnostic from [race.test.ts](../apps/api/src/race.test.ts) with a fresh test fixture:

```text
D1: 2 reviews passed, 1 confirmed (201), 1 conflict (409), 1 booking saved.
```

The test briefly holds a table lock in its own schema. It checks `pg_locks` until two separate inserts are waiting, then releases both. This makes the requests overlap reliably. The application itself uses no table-wide booking gate.

The second test checks group rollback. If D2 is taken and a customer requests D1, D2 and D3, the entire request fails. Another customer can still book D1 and D3. D2 can also be booked at another event.

## 6. Understand the fix in the code

This race test exercises the direct API. A validation response is a snapshot. Both customers can read “available” before either writes. The deciding operation happens inside [confirmBooking](../apps/api/src/bookings.ts).

1. Take one connection from the pool and issue `BEGIN`. Insert the booking using the price stored in the events table.
2. Insert all requested seats in a consistent order. The database enforces `PRIMARY KEY (event_id, seat_id)`. For example, only one row can represent `('sundown', 'D1')`.
3. `ON CONFLICT DO UPDATE` only replaces expired holds. Sold seats and active holds are skipped. `RETURNING seat_id` tells the API exactly which seats it obtained.
4. If the count matches the request, `COMMIT` saves the group. Otherwise `ROLLBACK` undoes the booking and any seats inserted by that attempt. The API returns HTTP 409.
5. Release the connection. RTK Query refreshes the seat map on the browser that submitted the request.

## 7. Inspect the rows yourself

Start an interactive PostgreSQL console from PowerShell.

```powershell
docker compose exec db psql -U scalepass -d scalepass
```

At the `scalepass=#` prompt, run these SQL statements.

```sql
SELECT event_id, count(*) AS sold
FROM booked_seats WHERE hold_token IS NULL GROUP BY event_id ORDER BY event_id;

SELECT b.id, b.event_id, array_agg(s.seat_id ORDER BY s.seat_id) AS seats,
       count(*) * b.price_in_rupees AS total_rupees
FROM bookings b JOIN booked_seats s ON s.booking_id = b.id
GROUP BY b.id ORDER BY b.created_at DESC;

SELECT event_id, seat_id, count(*)
FROM booked_seats GROUP BY event_id, seat_id HAVING count(*) > 1;
```

On a new database the sold counts are coast 10, orbit 13 and sundown 15. The second query shows only confirmed demo bookings. The last query should always return zero rows. Type `\q` to return to PowerShell.

## 8. Stop, restart or troubleshoot

- Stop the app with Ctrl+C in its terminal. Run `docker compose stop db` to stop PostgreSQL. The volume keeps your data. Avoid `docker compose down -v` because it deletes the volume.
- Next time, open Docker Desktop, run `npm.cmd run services:up`, then `npm.cmd run dev`. Run setup for a new database or new migrations.
- If the API cannot connect, check `docker compose ps` and `docker compose logs --tail 30 db`. Verify port 55432. If you see “relation does not exist”, run `npm.cmd run db:setup`.
- If Windows reports no active Node version, this project was tested with Node 24.22.1. In the current PowerShell session, use the directory of the installed npm executable as shown below. This is the session-only adjustment used during setup.

```powershell
$env:Path = (Split-Path (Get-Command npm.cmd).Source) + ';' + $env:Path
node --version
npm.cmd --version
```

## Reusable request for the next lesson

> Implement [feature] in ScalePass and keep the code beginner-friendly. Explain the problem with a short example. Show the commands you run, what each installs or changes, and how I can check the result in PowerShell. Add a test that reproduces the failure, implement the fix, and verify the success and failure paths. Update the README and the relevant guide with setup, expected output, troubleshooting and any data changes. Show me which files to read first. Leave Git staging, commits and pushes to me.
