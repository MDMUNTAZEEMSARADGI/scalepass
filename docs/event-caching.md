# Lab · How many times does PostgreSQL run the event query?

Open two seat maps for the same concert. Both browsers need the same public list. With one shared Redis key, the second browser can reuse the first browser's result. The first measurement to check is **database query count**. Response time on a laptop also includes local Docker, network and process overhead.

## Run the experiment

Follow the [README startup instructions](../README.md#1-start-the-services-and-api). PostgreSQL and Redis must be running. The automated tests launch their own servers, so you can leave the dev servers stopped.

```powershell
npm.cmd run services:up
docker compose exec -T redis redis-cli PING
npm.cmd run test:cache
```

Look for these diagnostics.

```text
2 HTTP reads across 2 API instances, 1 PostgreSQL query.
10 parallel reads on an empty cache, 1 PostgreSQL query.
```

The first test warms Redis through one API instance and reads through another. The second sends ten simultaneous reads to one instance. Both use the actual Redis service and count the database calls. To test simultaneous misses on different servers, run the [stampede and k6 lab](stampede-k6.md).

## Follow the request through the code

1. [server.ts](../apps/api/src/server.ts) passes the same Redis connection to the hold limiter and the event cache. They use separate keys. The browser's [RTK Query cache](../apps/web/src/eventsApi.ts) belongs to that browser, while Redis is shared by the API instances.
2. [app.ts](../apps/api/src/app.ts) sends `GET /api/events` through [eventCache.ts](../apps/api/src/eventCache.ts). The response remains an array of shows. The `X-Cache` response header identifies the path. `Cache-Control: no-store` keeps a browser HTTP cache from masking the server experiment.
3. On a **hit**, Redis returns the event list. On a **miss**, Express calls [getEventSnapshot](../apps/api/src/bookings.ts), saves the result in Redis and returns it. This pattern is called **cache-aside**.
4. While a query is running, other requests for that version on the same API instance await its promise. The promise is removed when the query finishes, including on failure. Across instances, a short Redis lease on the `:fill` key lets one server load the list. Readers that share the work return `COALESCED`.
5. After a successful hold, release or booking, the API deletes the cached list and its fill lease and updates the version marker in one Redis transaction. Invalid requests and rejected bookings leave a good cache intact.

The event list contains public event data, sold seat IDs and held seat IDs. It excludes hold tokens, booking IDs and internal deadlines. Validation, holds and confirmations still use PostgreSQL directly.

## Two ways a map can become stale

**A hold expires without an API call.** Suppose the normal cache lifetime is 30 seconds and D1 is held for another eight seconds. PostgreSQL reads the map and the earliest active deadline in one query. The cache uses the earlier of those deadlines, so D1 can only appear held in that Redis snapshot for eight seconds. The browser refreshes on its next poll.

**A slow read overlaps a write.** Imagine server A reads that D1 is free. Before it saves the list, server B books D1 and invalidates the cache. Server A's Lua script compares the current version with the one it read before querying PostgreSQL. The script also checks that A still owns the lease. A mismatch in either check prevents it from putting the old list back. The already-running request may still receive its original snapshot with `BYPASS`.

## Shorten the cache lifetime

Stop the dev servers with Ctrl+C. In the PowerShell terminal that launches the API, set the following variable. The allowed range is 1 to 3600 whole seconds.

```powershell
$env:SCALEPASS_EVENT_CACHE_SECONDS = '5'
npm.cmd run dev
```

A new setting applies to newly filled entries. Close any polling tabs, then run this in a second terminal at the project root. The first line removes only the disposable local event snapshot.

```powershell
docker compose exec -T redis redis-cli DEL scalepass:cache:events:v1
$url = 'http://127.0.0.1:4000/api/events'
curl.exe -sS -D - -o NUL $url | Select-String 'X-Cache:'
curl.exe -sS -D - -o NUL $url | Select-String 'X-Cache:'
Start-Sleep -Seconds 6
curl.exe -sS -D - -o NUL $url | Select-String 'X-Cache:'
```

Expect **MISS → HIT → MISS**. Restore the default by stopping the servers, then running these commands in the first terminal.

```powershell
Remove-Item Env:SCALEPASS_EVENT_CACHE_SECONDS -ErrorAction SilentlyContinue
npm.cmd run dev
```

## Inspect Redis and troubleshoot

```powershell
docker compose ps
docker compose exec -T redis redis-cli --scan --pattern 'scalepass:cache:events:*'
docker compose exec -T redis redis-cli TTL scalepass:cache:events:v1
docker compose exec -T redis redis-cli GET scalepass:cache:events:v1
```

- **TTL is -2.** The snapshot is missing. Request the events endpoint to populate it. A separate key ending in `:version` may still exist after a write.
- **The first request is a hit.** A polling tab or another client may have repopulated the list. Close those tabs before repeating the command-line test.
- **BYPASS keeps appearing.** Check `docker compose exec -T redis redis-cli PING` and the configured `SCALEPASS_REDIS_URL`. The default is `redis://127.0.0.1:56379`. Event reads fall back to PostgreSQL while Redis is unreachable or after the wait for another server exceeds its budget. The [rate limiter](rate-limiting.md) still returns 503 on new hold attempts during an outage.
- **A change made directly in SQL is missing from the map.** Direct SQL edits do not run the API invalidation step. A Redis error after a committed write can also leave the prior list visible until expiry. The short lifetime bounds that delay. The database remains authoritative.
- **A test prints an invalidation warning.** The outage test deliberately disconnects its own client. It verifies that a database commit still succeeds. The test does not stop the Redis container.

For this small demo, one write evicts the entire list. As the catalog grows, measure how often that happens before deciding whether to cache event details separately from seat availability.
