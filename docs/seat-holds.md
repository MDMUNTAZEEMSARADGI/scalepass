# Lab · Inspect a temporary seat hold

Start PostgreSQL, Redis and the app using the [README](../README.md). Open another PowerShell window. Use the default five minutes for this exercise so you have time to inspect each response. Each new hold attempt counts toward the [Redis limit](rate-limiting.md), including conflicts.

## Create a hold

```powershell
$api = 'http://127.0.0.1:4000/api'
$event = (Invoke-RestMethod "$api/events") | Where-Object id -eq 'sundown'
$event | Select-Object id, unavailable, held
```

Pick two seats absent from both lists. Substitute them below if D1 or D2 is taken.

```powershell
$selection = @{ eventId = 'sundown'; seats = @('D1', 'D2') }
$body = $selection | ConvertTo-Json
$hold = Invoke-RestMethod -Method Post -Uri "$api/holds" -ContentType 'application/json' -Body $body
$hold | Select-Object seats, totalInRupees, serverTime, expiresAt
```

Expect HTTP 201, ₹2,400 and two UTC timestamps. Both seats share one deadline. PowerShell keeps the token in `$hold.holdToken`. Keep it private. The public events API only returns seat IDs.

## Simulate a second customer

While the hold is active, send the same selection again without its token.

```powershell
try {
  Invoke-RestMethod -Method Post -Uri "$api/holds" -ContentType 'application/json' -Body $body
} catch {
  [int]$_.Exception.Response.StatusCode
  $_.ErrorDetails.Message
}
```

Expect HTTP 409 and the conflicting seat IDs. The second attempt gets no seats. The first hold keeps its original deadline. A direct request to `POST /api/bookings` without the token also cannot take these seats.

## Choose one ending

**Release without booking.** This is the reversible path. A successful release returns HTTP 204 with no response body. Run the first step again if you want to try another ending.

```powershell
$release = @{ holdToken = $hold.holdToken } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$api/holds/release" -ContentType 'application/json' -Body $release
(Invoke-RestMethod "$api/events") | Where-Object id -eq 'sundown' | Select-Object held
```

**Let it expire.** Wait until `expiresAt` or use the 15-second configuration in the README. Confirming with the expired token returns HTTP 409. A new customer can claim the seats without a cleanup process. The SQL check in the README filters out expired holds.

**Confirm a booking.** Use a fresh active hold. This command writes a persistent demo booking. It does not take payment.

```powershell
$confirmation = @{
  eventId = $hold.eventId
  seats = $hold.seats
  holdToken = $hold.holdToken
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$api/bookings" -ContentType 'application/json' -Body $confirmation
```

Expect HTTP 201 with a booking ID. The seats move from `held` to `unavailable`. A retry with the same token gets HTTP 409. If your connection failed during confirmation, inspect [the bookings query](postgresql.md#7-inspect-the-rows-yourself) before trying again.

## Why the timer is safe to close

PostgreSQL records a deadline on each seat. When another customer requests a seat, the database compares that deadline to its own clock. The browser only shows the remaining time. Changing the browser clock cannot extend the database deadline.

There are two separate transactions. The first claims the seats and commits immediately. The second converts them into a booking if the token, event, exact seat set and deadline still match. A customer who leaves mid-checkout uses no database connection while the timer runs.

## Troubleshooting

- **HTTP 429.** Wait for the time in `Retry-After` before creating a new hold. Confirmation and release are still available.
- **HTTP 503 on a new hold.** Check `docker compose exec -T redis redis-cli PING` and run `npm.cmd run services:up` if needed.

- **Column hold_token does not exist.** Run `npm.cmd run db:setup` at the repository root.
- **HTTP 400.** Check the JSON body, event ID, token format and seat IDs. Send one to four distinct seats.
- **HTTP 409.** Recheck the event map. Another customer may hold a seat, the hold may have expired, or the submitted selection may differ.
- **The countdown still shows five minutes.** Set `$env:SCALEPASS_HOLD_SECONDS` in the terminal that starts the API, restart it and create a new hold.
- **The map looks behind.** Other tabs poll every five seconds. Reload the observing tab. Never refresh the tab holding the token if you want to keep using it.
