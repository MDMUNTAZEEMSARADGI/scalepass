import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import type { Show } from '../../../packages/types/event.ts'
import { startApi } from './testApi.ts'
import { createEventCache } from './eventCache.ts'
import { getEventSnapshot } from './bookings.ts'

async function read(api: string, expected: 'MISS' | 'HIT' | 'BYPASS') {
  const response = await fetch(api + '/events')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('X-Cache'), expected)
  const events: Show[] = await response.json()
  const show = events.find((event) => event.id === 'sundown')
  assert.ok(show)
  return show
}

function post(api: string, path: string, body: object) {
  return fetch(api + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const selection = { eventId: 'sundown', seats: ['D1'] }

test('a second API instance serves a hit without another PostgreSQL query', async (t) => {
  const { api, startInstance, pool } = await startApi(t)
  const second = await startInstance()
  const query = t.mock.method(pool, 'query')
  const original = await read(api, 'MISS')
  assert.deepEqual(await read(second.api, 'HIT'), original)
  assert.equal(query.mock.callCount(), 1)
  t.diagnostic('2 HTTP reads across 2 API instances, 1 PostgreSQL query.')
})

test('holds, releases and both booking paths invalidate the shared event list', async (t) => {
  const { api, startInstance } = await startApi(t)
  const writer = await startInstance()
  await read(api, 'MISS')
  const hold = await (await post(writer.api, '/holds', selection)).json()
  assert.deepEqual((await read(api, 'MISS')).held, ['D1'])
  assert.deepEqual((await read(api, 'HIT')).held, ['D1'])
  assert.equal((await post(writer.api, '/holds/release', { holdToken: hold.holdToken })).status, 204)
  assert.deepEqual((await read(api, 'MISS')).held, [])

  const next = await (await post(writer.api, '/holds', selection)).json()
  await read(api, 'MISS')
  assert.equal((await post(writer.api, '/bookings', { ...selection, holdToken: next.holdToken })).status, 201)
  const sold = await read(api, 'MISS')
  assert.deepEqual(sold.held, [])
  assert.ok(sold.unavailable.includes('D1'))
  assert.equal((await post(writer.api, '/bookings', selection)).status, 409)
  await read(api, 'HIT')
  assert.equal((await post(writer.api, '/bookings', { ...selection, seats: ['D2'] })).status, 201)
  assert.ok((await read(api, 'MISS')).unavailable.includes('D2'))
})

test('hits do not renew the deadline and validation always reads current prices', async (t) => {
  const { api, redis, cacheKey, pool } = await startApi(t)
  const first = await read(api, 'MISS')
  const deadline = await redis.pExpireTime(cacheKey)
  assert.ok(deadline > 0)
  // Simulate a price edit outside the app in this test schema only.
  await pool.query("UPDATE events SET price_in_rupees = 999 WHERE id = 'sundown'")
  assert.deepEqual(await read(api, 'HIT'), first)
  assert.equal(await redis.pExpireTime(cacheKey), deadline)
  const quote = await (await post(api, '/bookings/validate', selection)).json()
  assert.equal(quote.totalInRupees, 999)
  await redis.pExpire(cacheKey, 10)
  await delay(30)
  assert.equal((await read(api, 'MISS')).priceInRupees, 999)
})

test('the snapshot expires with the earliest hold even when no request releases it', async (t) => {
  const { api, redis, cacheKey, pool } = await startApi(t)
  const hold = await (await post(api, '/holds', selection)).json()
  await post(api, '/holds', { ...selection, seats: ['D2'] })
  // Give only D1 a short lifetime. The other seat stays held.
  const { rows: [seat] } = await pool.query(`
    UPDATE booked_seats SET hold_until = clock_timestamp() + interval '2 seconds'
    WHERE hold_token = $1 RETURNING hold_until
  `, [hold.holdToken])
  assert.deepEqual((await read(api, 'MISS')).held, ['D1', 'D2'])
  const deadline = await redis.pExpireTime(cacheKey)
  assert.equal(deadline, seat.hold_until.getTime())
  assert.ok(!(await redis.get(cacheKey))?.includes(hold.holdToken))
  await delay(Math.max(0, await redis.pTTL(cacheKey)) + 100)
  assert.deepEqual((await read(api, 'MISS')).held, ['D2'])
})

test('invalid cache data is repaired and Redis failure leaves the event list available', async (t) => {
  const { api, redis, cacheKey } = await startApi(t)
  await redis.set(cacheKey, '{broken', { EX: 30 })
  const original = await read(api, 'MISS')
  assert.deepEqual(await read(api, 'HIT'), original)
  redis.destroy()
  assert.deepEqual(await read(api, 'BYPASS'), original)
  assert.equal((await post(api, '/bookings', selection)).status, 201)
  assert.ok((await read(api, 'BYPASS')).unavailable.includes('D1'))
})

test('a slow cache fill cannot overwrite a booking committed by a second instance', async (t) => {
  const { api, pool, redis, cacheKey } = await startApi(t)
  const reader = createEventCache(redis, async () => {
    const old = await getEventSnapshot(pool)
    assert.equal((await post(api, '/bookings', selection)).status, 201)
    await read(api, 'MISS')
    return old
  }, 30, cacheKey)
  assert.equal((await reader.read()).status, 'BYPASS')
  assert.ok((await read(api, 'HIT')).unavailable.includes('D1'))
})

test('concurrent cold reads on one server share the same database query', async (t) => {
  const { redis, pool, cacheKey } = await startApi(t)
  let queries = 0
  const reader = createEventCache(redis, async () => {
    queries++
    return getEventSnapshot(pool)
  }, 30, cacheKey)
  const results = await Promise.all(Array.from({ length: 10 }, () => reader.read()))
  assert.equal(queries, 1)
  assert.ok(results.every((result) => result.events.length === 3))
  t.diagnostic('10 parallel reads on an empty cache, 1 PostgreSQL query.')
})
