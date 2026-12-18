# Lab · What happens when 20 readers miss the cache together?

**Predict the result.** Server A and server B both check Redis. The event list has just expired. Each server can share a running query with its own requests. How many queries can still reach PostgreSQL?

## 1. Force the race

Follow the [PowerShell setup](../README.md#1-start-the-services-and-api) once. Use the local Docker services for this exercise. From the repository root, run the following commands.

```powershell
npm.cmd run services:up
docker compose exec -T redis redis-cli PING
npm.cmd run test:stampede
```

Expect `PONG` and six passing tests. The first prints the following diagnostic.

```text
20 reads across 2 independent caches, 1 PostgreSQL query.
```

Open [stampede.test.ts](../apps/api/src/stampede.test.ts). The first test alternates 20 calls between two cache objects with separate Redis connections. They share a Redis key. The test delays the query by 100 ms so the second reader has time to see the empty cache. The API and k6 benchmark contain no artificial database delay.

With only a local promise, A and B can **each** start a query. With the new Redis lease, both can see that one load is already in progress.

## 2. Trace one cache miss

Open [eventCache.ts](../apps/api/src/eventCache.ts). Follow the functions in this order.

| Function | Server A | Server B |
| --- | --- | --- |
| `read` | Reads the list and version together. The list is missing. | Also sees a miss. |
| `share` | Starts one promise for this version. Other requests on A join it. | Starts its own promise. B cannot see A’s memory. |
| `coordinate` | Wins the Redis lease. Rechecks the list in case another request just filled it. | Loses the lease. Rechecks Redis and pauses briefly before retrying. |
| `fill` | Queries PostgreSQL and publishes the list if the version and owner still match. Returns `MISS`. | Finds the new list and returns `COALESCED`. |
| Next `read` | Returns `HIT` immediately. | Returns `HIT` immediately. |

The key line is the Redis command inside `coordinate`.

```ts
await redis.set(lockKey, owner, { NX: true, PX: leaseMs })
```

- `lockKey` is the event key with `:fill` appended. The lease controls who reloads the list. PostgreSQL still decides who can book a seat.
- `NX` sets the key only if it is absent. Redis makes the decision in a single command.
- `PX` sets a lifetime in milliseconds. After 2,000 ms a crashed server’s lease expires automatically. The event list itself lives for up to 30 seconds or until the next hold expires, whichever comes first.
- `owner` is a random token for this attempt. A Lua script checks the token before deleting the lease. If A pauses and B takes over, A cannot delete B’s lease or overwrite B’s result.

**What if someone books a seat during the query?** Invalidation removes the snapshot and lease and changes the version in one Redis transaction. The publish script checks the version and owner together before writing. The in-flight request can receive its original snapshot with `BYPASS`. The next reader can fetch the new map.

**What if the winner fails?** A query error releases the lease in `finally` and propagates to the caller. A waiting server retries with increasing delays and a small random offset so the servers do not all retry together. After about 2.5 seconds of waiting, or if Redis fails, it reads PostgreSQL without publishing and returns `BYPASS`. A slow query that outlives its lease can cause extra work. The one-query result assumes a healthy Redis service and a fill that finishes within the lease.

## 3. Measure real HTTP requests with k6

```powershell
docker run --rm grafana/k6:1.4.2 version
npm.cmd run perf:events
```

[run.ts](../apps/api/performance/run.ts) creates three demo shows in a temporary PostgreSQL schema. Each mode gets two Express app instances with independent caches and Redis connections, running in **one Node.js process** with a shared database pool. Only the events read route is exposed on temporary loopback ports. The runner uses a new Redis key per mode so every run starts cold.

[events.k6.js](../apps/api/performance/events.k6.js) sends 10 virtual users to each instance. Each user reads the list 10 times with a 100 ms pause after each read. That gives 200 requests per mode and 600 overall. The first burst exercises the empty cache. Later reads exercise the warm cache. At the end, the runner closes the listeners and drops its temporary schema. Test keys expire on their own.

### Read the table

One local run produced these results. Your timings and the split between hits and shared requests will vary.

| Mode | Queries | Requests | Failures | Hits | Misses | Shared | Bypasses | p95 ms | Requests/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| uncached | 200 | 200 | 0 | 0 | 0 | 0 | 200 | 119.93 | 150.6 |
| local | 2 | 200 | 0 | 180 | 2 | 18 | 0 | 19.67 | 177.4 |
| redis | 1 | 200 | 0 | 180 | 1 | 19 | 0 | 24.53 | 176.3 |

1. **Check correctness first.** Expect 200 requests and zero HTTP failures per row. k6 also checks for HTTP 200, three shows and a recognized `X-Cache` header.
2. **Count database work.** The runner counts calls to [getEventSnapshot](../apps/api/src/bookings.ts), which issues one event query per call. Setup queries are excluded. In the Redis row, one request filled the cache, 19 shared the result and 180 found it ready. All 200 requests are accounted for.
3. **Compare latency.** At p95, about 95% of requests finished in that time or less. Coordination saved one query compared with local sharing, but p95 increased by 4.86 ms in this run. Waiting for another server can add latency. These measurements include both cold and warm reads.
4. **Interpret throughput.** `rps` is the average completed requests per second. Users wait for responses and pause between requests, so this short run cannot tell you the maximum traffic the service can handle.

### Repeat the experiment

```powershell
1..3 | ForEach-Object {
  npm.cmd run perf:events
  if ($LASTEXITCODE -ne 0) { throw 'Benchmark failed. Inspect the output above.' }
}
```

Compare the three `queries` columns before comparing timings. The local case can also show one query if A finishes before B sees the miss. The first test deliberately creates overlap to make the race easier to reproduce.

## 4. Diagnose failures

- **Docker or k6 is missing.** Start Docker Desktop with Linux containers and run `docker pull grafana/k6:1.4.2`. The runner streams the script into a disposable container. No global k6 installation is required.
- **Connection refused.** Check `docker compose ps` and `docker compose exec -T redis redis-cli PING`. Check that any `SCALEPASS_DATABASE_URL` and `SCALEPASS_REDIS_URL` overrides point to your local services. The k6 container uses Docker Desktop’s `host.docker.internal` to reach the temporary ports. Starting the regular API on port 4000 will not change those ports.
- **k6 exits with an error.** For each mode the thresholds require 200 requests, zero HTTP failures, all checks passing and p95 below 1,000 ms. The latency target is a local exercise setting. Inspect the failing mode and rerun with other heavy workloads stopped.
- **The table prints but the command fails.** The runner also requires one event query, one miss and zero bypasses in the Redis row. Run `npm.cmd run test:stampede` to isolate lease and fallback behavior, then `npm.cmd run test:cache` to check [invalidation and expiry](event-caching.md). No Redis flush is needed.
