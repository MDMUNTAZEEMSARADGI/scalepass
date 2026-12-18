# Lab · Why two API servers need one Redis counter

Imagine two Express servers behind a load balancer. With a local counter on each server, one IP could make five attempts on each. ScalePass uses the same Redis key from both processes so the customer gets one allowance. PostgreSQL still decides who owns a seat.

## What changed

| Component | Role |
| --- | --- |
| [Compose](../compose.yaml) | Runs Redis 7 on Windows loopback port 56379, forwarded to port 6379 in the container. PostgreSQL stays on port 55432. |
| [Server](../apps/api/src/server.ts) | Connects the Node Redis client and reads the configuration at startup. |
| [Limiter](../apps/api/src/rateLimit.ts) | Counts attempts and responds with headers, HTTP 429 or HTTP 503. |
| [Express route](../apps/api/src/app.ts) | Checks the limit before parsing the body or creating a seat hold. |
| [Hold dialog](../apps/web/src/HoldDialog.tsx) | Shows a countdown after HTTP 429. Only a click on **Try again** submits another request. |

I added the Node client with `npm.cmd install -w @scalepass/api redis@5 --no-audit --no-fund`. The locked version is 5.12.5. The client runs in Node. The Redis server and the `redis-cli` tool run inside Docker. No separate Windows Redis installation is needed.

Start with the [README setup and six-request test](../README.md). You can check each part from PowerShell.

```powershell
npm.cmd ls redis -w @scalepass/api
docker compose port redis 6379
docker compose exec -T redis redis-cli PING
docker compose exec -T redis redis-cli --scan --pattern 'scalepass:rate:holds:*'
```

Expect `127.0.0.1:56379` and `PONG`. An empty scan is normal before a request or after expiry.

## Trace one request

For the local IP, ScalePass uses `scalepass:rate:holds:127.0.0.1`. The first attempt starts a fixed window, measured from that attempt. Redis runs this Lua script as one operation.

```lua
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return {count, redis.call('PTTL', KEYS[1])}
```

1. `INCR` creates a missing counter at 1 or adds one to the current value.
2. `EXPIRE` attaches a lifetime only on the first attempt. If the application used separate commands and stopped between them, a key could be left with no expiry. The script keeps the work together.
3. `PTTL` reports milliseconds left. Express rounds up to whole seconds for the response. `TTL` in the README reports seconds directly.
4. If the count exceeds the limit, Express stops the request. Otherwise the normal body validation and booking code run.

| Header | Meaning |
| --- | --- |
| `RateLimit-Limit` | Attempts allowed in one window |
| `RateLimit-Remaining` | Attempts left, never below zero |
| `RateLimit-Reset` | Seconds to the end of the current window |
| `Retry-After` | Suggested wait in seconds on 429 or 503 |

A successful hold, a seat conflict and an invalid request each count once. One request for four seats also counts once. An expired Redis key resets the quota without releasing seats. Releasing a seat does not refund an attempt.

## Short experiment · Two attempts in ten seconds

Stop the dev servers with Ctrl+C. Let any existing counter expire first. Restarting Express alone leaves Redis counters intact. In PowerShell run the following.

```powershell
$env:SCALEPASS_HOLD_LIMIT = '2'
$env:SCALEPASS_RATE_WINDOW_SECONDS = '10'
npm.cmd run dev
```

In a second terminal, run three empty requests. Expect 400, 400 and 429. Wait eleven seconds. The next empty request should reach validation again.

```powershell
$url = 'http://127.0.0.1:4000/api/holds'
1..3 | ForEach-Object {
  curl.exe -sS -i -H 'Content-Type: application/json' -d '{}' $url
  Write-Output ''
}
Start-Sleep -Seconds 11
curl.exe -sS -i -H 'Content-Type: application/json' -d '{}' $url
```

Restore the defaults in the first terminal after stopping the app.

```powershell
Remove-Item Env:SCALEPASS_HOLD_LIMIT -ErrorAction SilentlyContinue
Remove-Item Env:SCALEPASS_RATE_WINDOW_SECONDS -ErrorAction SilentlyContinue
npm.cmd run dev
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `SCALEPASS_HOLD_LIMIT` | 5 | Positive number of attempts per IP per window |
| `SCALEPASS_RATE_WINDOW_SECONDS` | 60 | Whole seconds from 1 to 86400 |
| `SCALEPASS_REDIS_URL` | `redis://127.0.0.1:56379` | Shared Redis service for the API and tests |
| `SCALEPASS_HOLD_SECONDS` | 300 | Separate PostgreSQL seat reservation duration |

## Failure behavior and trade-offs

- **429** means the IP has used its quota. Wait for the advertised time. Local browser tabs, Postman and PowerShell share the loopback address.
- **503** means the limiter could not check Redis. New hold creation pauses rather than accepting unlimited attempts. Customers can still view events and confirm or release existing holds if PostgreSQL is healthy. The client reconnects automatically. Check `docker compose ps` and `docker compose logs --tail 30 redis`, then run `npm.cmd run services:up`.
- **No permanent Redis data** is needed here. The demo disables Redis persistence. Restarting Redis resets counters. PostgreSQL keeps holds and sales in its own volume.
- **Fixed windows permit bursts near a reset.** A customer can use the remaining attempts just before expiry and get another allowance moments later. A sliding window is an alternative if that matters.
- **One IP can represent many people.** Express uses the peer IP. In this setup, arbitrary forwarding headers do not change the quota. Before deployment, account for the actual proxy chain and authenticated user identities. This lesson covers only new hold attempts. Limiting active holds per user or direct bookings would require additional rules.

## Verify without interrupting a running demo

Run `npm.cmd run test:limits` with PostgreSQL and Redis running. The [tests](../apps/api/src/rateLimit.test.ts) disconnect only a private test client to simulate an outage. They also check an unchanged expiry after rejection, automatic reset, the two-server burst, and the ability to release or confirm while over quota.
