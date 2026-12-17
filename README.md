# ScalePass

A local event booking demo built with React, Redux Toolkit, RTK Query, Express and PostgreSQL. Pick up to four seats, review the price, then confirm a booking. No payment is taken.

**Current lesson · Prevent double bookings.** Two customers can see the same free seat. Only one can confirm it. Follow the [PostgreSQL lab](docs/postgresql.md) for the Windows setup, SQL checks, race test and troubleshooting.

## Start locally

Use Node.js 24, npm and Docker Desktop with Linux containers. Run from the repository root in PowerShell. On a fresh checkout, run `npm.cmd ci` first.

```powershell
docker desktop start
npm.cmd run db:up
npm.cmd run db:setup
npm.cmd run dev
```

Open [ScalePass](http://127.0.0.1:5173/) or the [events API](http://127.0.0.1:4000/api/events). Skip the first command if Docker is running. The setup script creates missing tables and seeds demo data without resetting bookings. Stop the app with Ctrl+C. Use `docker compose stop db` to stop PostgreSQL and keep its data.

## See the race

In a second terminal, run `npm.cmd run test:race`. It starts isolated HTTP servers and uses temporary PostgreSQL schemas. It does not require the web app or change your demo bookings.

```text
D1: 2 reviews passed, 1 confirmed (201), 1 conflict (409), 1 booking saved.
```

To try it manually, open two tabs. Review D1 in the first tab and D1 plus D2 in the second tab for the same event. Confirm the first booking, then the second. The second tab reports D1 as taken. Return to the map and check that D2 is still available. This exercise saves one demo booking, so pick different available seats next time.

## Follow a booking through the code

| Action | What to look for |
| --- | --- |
| Browse events | [RTK Query](apps/web/src/eventsApi.ts) caches `GET /api/events`. PostgreSQL supplies the events and sold seats. |
| Select seats | The [Redux slice](apps/web/src/booking.ts) allows deselection even at the four-seat limit. Each click stays local. |
| Review | [Express](apps/api/src/app.ts) checks the event, seat IDs, availability, duplicates and seat count at `POST /api/bookings/validate`. Review returns a price without holding inventory. |
| Confirm | [The transaction](apps/api/src/bookings.ts) handles `POST /api/bookings`. The [database key](apps/api/db/001-bookings.sql) protects each event and seat pair. |
| Return to the map | [The dialog](apps/web/src/App.tsx) displays a booking ID or explains the conflict. RTK Query refreshes the map after confirmation or a conflict. |

Both POST routes accept `{ "eventId": "sundown", "seats": ["D1", "D2"] }`. The API computes the total from the stored price. Invalid selections return 400, unknown events return 404, and taken seats return 409.

## Verify changes

```powershell
npm.cmd test
npm.cmd run build
git diff --check
```

The API tests require a running database. The build type-checks both apps and bundles the frontend.

## Demo limits

The sample data uses one 60-seat layout. Confirmations persist in the local Docker volume. The demo has no login, payment, cancellation, temporary holds or live updates across tabs. Keep it local. A lost response after a commit may leave a saved booking even though the browser did not receive the booking ID.
