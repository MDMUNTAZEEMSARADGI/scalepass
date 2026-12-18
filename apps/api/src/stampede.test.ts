import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createEventCache } from './eventCache.ts'
import { getEventSnapshot } from './bookings.ts'
import { startApi } from './testApi.ts'

test('a cold burst across two independent caches runs one PostgreSQL query', async (t) => {
  const { redis, cacheKey, pool, startInstance } = await startApi(t)
  const second = await startInstance()
  let queries = 0
  const load = async () => {
    queries++
    await delay(100) // Keep the miss open long enough for both instances to see it.
    return getEventSnapshot(pool)
  }
  const a = createEventCache(redis, load, 30, cacheKey)
  const b = createEventCache(second.redis, load, 30, cacheKey)
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).read()))
  assert.ok(results.every((result) => result.events.length === 3))
  assert.equal(queries, 1)
  assert.equal(results.filter((result) => result.status === 'MISS').length, 1)
  assert.ok(results.some((result) => result.status === 'COALESCED'))
  assert.equal(await redis.exists(cacheKey + ':fill'), 0)
  t.diagnostic('20 reads across 2 independent caches, 1 PostgreSQL query.')
})

test('a failed query frees the lease immediately and the next request can recover', async (t) => {
  const { redis, cacheKey, pool } = await startApi(t)
  let fail = true
  const cache = createEventCache(redis, async () => {
    if (fail) throw new Error('database error')
    return getEventSnapshot(pool)
  }, 30, cacheKey)
  await assert.rejects(cache.read(), /database error/)
  assert.equal(await redis.exists(cacheKey + ':fill'), 0)
  fail = false
  assert.equal((await cache.read()).status, 'MISS')
})

test('a crashed owner leaves a short lease that expires before another reader fills', async (t) => {
  const { redis, cacheKey, pool } = await startApi(t)
  const lockKey = cacheKey + ':fill'
  await redis.set(lockKey, 'crashed', { PX: 150 })
  const cache = createEventCache(redis, async () => {
    assert.notEqual(await redis.get(lockKey), 'crashed')
    return getEventSnapshot(pool)
  }, 30, cacheKey)
  assert.equal((await cache.read()).status, 'MISS')
})

test('an old owner cannot publish data or release the next owner’s lease', async (t) => {
  const { redis, cacheKey, pool } = await startApi(t)
  const lockKey = cacheKey + ':fill'
  const slow = createEventCache(redis, async () => {
    const old = await getEventSnapshot(pool)
    // Simulate a pause longer than the lease followed by another owner taking over.
    await redis.set(lockKey, 'replacement', { PX: 5000 })
    return old
  }, 30, cacheKey)
  assert.equal((await slow.read()).status, 'BYPASS')
  assert.equal(await redis.get(lockKey), 'replacement')
  assert.equal(await redis.exists(cacheKey), 0)
})

test('a busy lease beyond the wait budget triggers a shared, uncached read', async (t) => {
  const { redis, cacheKey, pool } = await startApi(t)
  const lockKey = cacheKey + ':fill'
  await redis.set(lockKey, 'busy', { PX: 10000 })
  const query = t.mock.method(pool, 'query')
  const cache = createEventCache(redis, () => getEventSnapshot(pool), 30, cacheKey)
  const reads = await Promise.all([cache.read(), cache.read()])
  assert.ok(reads.every((read) => read.status === 'BYPASS' && read.events.length === 3))
  assert.equal(query.mock.callCount(), 1)
  assert.equal(await redis.get(lockKey), 'busy')
  assert.equal(await redis.exists(cacheKey), 0)
})

test('during a Redis outage simultaneous requests still share work on one instance', async (t) => {
  const { redis, cacheKey, pool } = await startApi(t)
  redis.destroy()
  const query = t.mock.method(pool, 'query')
  const cache = createEventCache(redis, () => getEventSnapshot(pool), 30, cacheKey)
  const reads = await Promise.all(Array.from({ length: 10 }, () => cache.read()))
  assert.ok(reads.every((read) => read.status === 'BYPASS' && read.events.length === 3))
  assert.equal(query.mock.callCount(), 1)
})
