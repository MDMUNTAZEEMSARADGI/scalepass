import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { startApi } from './testApi.ts'

function post(api: string, path: string, body: object, headers: Record<string, string> = {}) {
  return fetch(api + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

const selection = { eventId: 'sundown', seats: ['D1'] }

test('five hold attempts are allowed, then even a valid hold is blocked before PostgreSQL', async (t) => {
  const { api, pool } = await startApi(t)
  for (let i = 1; i <= 5; i++) {
    const response = await post(api, '/holds', {})
    assert.equal(response.status, 400)
    assert.equal(response.headers.get('RateLimit-Limit'), '5')
    assert.equal(response.headers.get('RateLimit-Remaining'), String(5 - i))
  }
  const blocked = await post(api, '/holds', selection, { 'X-Forwarded-For': '192.0.2.42' })
  assert.equal(blocked.status, 429)
  const retry = Number(blocked.headers.get('Retry-After'))
  assert.ok(retry > 0 && retry <= 60)
  assert.equal(blocked.headers.get('RateLimit-Remaining'), '0')
  assert.equal(blocked.headers.get('RateLimit-Reset'), String(retry))
  assert.equal((await blocked.json()).retryAfterSeconds, retry)
  assert.equal((await pool.query('SELECT seat_id FROM booked_seats WHERE hold_token IS NOT NULL')).rowCount, 0)
})

test('two independent API instances share the same atomic counter under load', async (t) => {
  const { api, startInstance } = await startApi(t)
  const second = await startInstance()
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    post(i % 2 === 0 ? api : second.api, '/holds', {})))
  assert.equal(results.filter((r) => r.status === 400).length, 5)
  assert.equal(results.filter((r) => r.status === 429).length, 7)
  t.diagnostic('12 parallel attempts across two API instances: 5 reached validation, 7 blocked.')
})

test('blocked attempts do not extend the window and a fresh window accepts a hold', async (t) => {
  const { api, redis, prefix } = await startApi(t, { limit: 1, windowSeconds: 10 })
  const key = prefix + ':127.0.0.1'
  assert.equal((await post(api, '/holds', {})).status, 400)
  const deadline = await redis.pExpireTime(key)
  assert.ok(deadline > 0)
  assert.equal((await post(api, '/holds', {})).status, 429)
  assert.equal(await redis.pExpireTime(key), deadline)
  // Shorten only this isolated key's remaining lifetime for a fast test.
  await redis.pExpire(key, 10)
  await delay(30)
  const accepted = await post(api, '/holds', selection)
  assert.equal(accepted.status, 201)
  assert.equal(accepted.headers.get('RateLimit-Remaining'), '0')
})

test('exhausting the quota leaves event reads, confirmation and release available', async (t) => {
  const { api } = await startApi(t, { limit: 2 })
  const hold = await (await post(api, '/holds', selection)).json()
  const other = await (await post(api, '/holds', { ...selection, seats: ['D2'] })).json()
  assert.equal((await post(api, '/holds', selection)).status, 429)
  assert.equal((await fetch(api + '/events')).status, 200)
  assert.equal((await post(api, '/holds/release', { holdToken: other.holdToken })).status, 204)
  assert.equal((await post(api, '/bookings', { ...selection, holdToken: hold.holdToken })).status, 201)
})

test('a Redis outage blocks new holds with 503 while existing holds can be released', async (t) => {
  const { api, redis } = await startApi(t)
  const hold = await (await post(api, '/holds', selection)).json()
  redis.destroy()
  const offline = await post(api, '/holds', selection)
  assert.equal(offline.status, 503)
  assert.equal(offline.headers.get('Retry-After'), '5')
  assert.equal((await post(api, '/holds/release', { holdToken: hold.holdToken })).status, 204)
})
