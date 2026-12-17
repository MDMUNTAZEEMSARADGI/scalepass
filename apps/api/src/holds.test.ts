import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startApi } from './testApi.ts'
import type { Show } from '../../../packages/types/event.ts'

async function fixture(t: TestContext) {
  const { api, pool } = await startApi(t)
  const post = (path: string, body: object) => fetch(api + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const show = async () => {
    const events: Show[] = await (await fetch(api + '/events')).json()
    return events.find((event) => event.id === 'sundown')!
  }
  return { pool, post, show }
}

const selection = { eventId: 'sundown', seats: ['D1', 'D2'] }

test('two competing customers get one hold and one conflict, with no partial holds', async (t) => {
  const { post, show } = await fixture(t)
  const attempts = await Promise.all([
    post('/holds', selection),
    post('/holds', { ...selection, seats: ['D2', 'D1'] }),
  ])
  assert.deepEqual(attempts.map((response) => response.status).sort(), [201, 409])
  const hold = await attempts.find((response) => response.ok)!.json()
  assert.equal(hold.totalInRupees, 2400)
  assert.ok(Date.parse(hold.expiresAt) > Date.parse(hold.serverTime))
  const event = await show()
  assert.deepEqual(event.held, ['D1', 'D2'])
  assert.ok(!JSON.stringify(event).includes(hold.holdToken))
  assert.equal((await post('/bookings/validate', selection)).status, 409)
  assert.equal((await post('/bookings', selection)).status, 409)
  assert.equal((await post('/holds', { ...selection, seats: ['D1', 'D3'] })).status, 409)
  assert.deepEqual((await show()).held, ['D1', 'D2'])
  assert.equal((await post('/holds', { eventId: 'coast', seats: ['D1'] })).status, 201)
  t.diagnostic('Two competing holds: one 201, one 409. No partial hold or direct booking.')
})

test('only the exact active hold converts to a booking, once', async (t) => {
  const { post, show, pool } = await fixture(t)
  const { holdToken } = await (await post('/holds', selection)).json()
  const request = { ...selection, holdToken }
  assert.equal((await post('/bookings', { ...request, holdToken: randomUUID() })).status, 409)
  assert.equal((await post('/bookings', { ...request, seats: ['D1'] })).status, 409)
  assert.equal((await post('/bookings', { ...request, seats: ['D1', 'D3'] })).status, 409)
  assert.equal((await post('/bookings', { ...request, eventId: 'coast' })).status, 409)
  const attempts = await Promise.all([post('/bookings', request), post('/bookings', request)])
  assert.deepEqual(attempts.map((response) => response.status).sort(), [201, 409])
  assert.equal((await pool.query('SELECT id FROM bookings')).rowCount, 1)
  assert.equal((await post('/bookings', request)).status, 409)
  await post('/holds/release', { holdToken })
  const event = await show()
  assert.deepEqual(event.held, [])
  assert.ok(event.unavailable.includes('D1') && event.unavailable.includes('D2'))
  assert.equal((await post('/holds', selection)).status, 409)
})

test('simultaneous release and confirmation leave either a full booking or no claim', async (t) => {
  const { post, pool, show } = await fixture(t)
  const { holdToken } = await (await post('/holds', selection)).json()
  const [release, confirm] = await Promise.all([
    post('/holds/release', { holdToken }),
    post('/bookings', { ...selection, holdToken }),
  ])
  assert.equal(release.status, 204)
  assert.ok([201, 409].includes(confirm.status))
  const event = await show()
  assert.deepEqual(event.held, [])
  const sold = event.unavailable.filter((seat) => selection.seats.includes(seat))
  assert.deepEqual(sold, confirm.ok ? selection.seats : [])
  assert.equal((await pool.query('SELECT id FROM bookings')).rowCount, confirm.ok ? 1 : 0)
})

test('expiry frees seats without a cleanup job and old tokens cannot affect the new owner', async (t) => {
  const { post, pool, show } = await fixture(t)
  const { holdToken } = await (await post('/holds', selection)).json()
  // Advance just these test rows past their deadline instead of sleeping for five minutes.
  await pool.query("UPDATE booked_seats SET hold_until = clock_timestamp() - interval '1 second' WHERE hold_token = $1", [holdToken])
  assert.deepEqual((await show()).held, [])
  assert.equal((await post('/bookings', { ...selection, holdToken })).status, 409)
  assert.equal((await post('/bookings/validate', selection)).status, 200)
  const next = await post('/holds', { ...selection, seats: ['D1'] })
  assert.equal(next.status, 201)
  await post('/holds/release', { holdToken })
  assert.deepEqual((await show()).held, ['D1'])
  assert.equal((await post('/bookings', { ...selection, seats: ['D2'] })).status, 201)
})

test('release is repeatable, validates input and leaves sold seats alone', async (t) => {
  const { post, show } = await fixture(t)
  assert.equal((await post('/holds', { ...selection, seats: ['A2'] })).status, 409)
  assert.equal((await post('/holds', { ...selection, seats: ['D1', 'D1'] })).status, 400)
  assert.equal((await post('/holds', { ...selection, eventId: 'missing' })).status, 404)
  assert.equal((await post('/holds/release', {})).status, 400)
  assert.equal((await post('/bookings', { ...selection, holdToken: null })).status, 400)
  const { holdToken } = await (await post('/holds', selection)).json()
  await post('/holds/release', { holdToken: randomUUID() })
  assert.deepEqual((await show()).held, ['D1', 'D2'])
  for (let i = 0; i < 2; i++) {
    assert.equal((await post('/holds/release', { holdToken })).status, 204)
  }
  assert.deepEqual((await show()).held, [])
  assert.equal((await post('/bookings', { ...selection, holdToken })).status, 409)
  assert.equal((await post('/holds', selection)).status, 201)
})
