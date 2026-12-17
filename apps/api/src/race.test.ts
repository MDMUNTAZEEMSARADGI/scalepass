import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import type { Show } from '../../../packages/types/event.ts'
import { startApi } from './testApi.ts'

test('two customers race for D1 after both reviews succeed', async (t) => {
  const { api, pool } = await startApi(t)
  const post = (path: string) => fetch(api + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventId: 'sundown', seats: ['D1'], totalInRupees: 1 }),
  })
  for (let i = 0; i < 2; i++) {
    assert.equal((await post('/bookings/validate')).status, 200)
  }

  // Test only. Hold both INSERTs at the starting line until we can see both waiters.
  const gate = await pool.connect()
  const attempts: Promise<Response>[] = []
  try {
    await gate.query('BEGIN')
    await gate.query('LOCK TABLE booked_seats IN SHARE MODE')
    attempts.push(post('/bookings'), post('/bookings'))
    const deadline = Date.now() + 5000
    while (true) {
      const waiting = await gate.query(`
        SELECT pid FROM pg_locks
        WHERE relation = 'booked_seats'::regclass AND mode = 'RowExclusiveLock' AND NOT granted
      `)
      if (waiting.rowCount === 2) break
      assert.ok(Date.now() < deadline, 'Expected two concurrent seat inserts')
      await delay(10)
    }
  } finally {
    await gate.query('ROLLBACK')
    gate.release()
    await Promise.allSettled(attempts)
  }

  const results = await Promise.all(attempts)
  const [winner, loser] = results.sort((a, b) => a.status - b.status)
  assert.equal(winner.status, 201)
  assert.equal(loser.status, 409)
  const booking = await winner.json()
  assert.equal(booking.totalInRupees, 1200)
  assert.deepEqual((await loser.json()).unavailable, ['D1'])

  const saved = await pool.query('SELECT id FROM bookings')
  assert.deepEqual(saved.rows, [{ id: booking.bookingId }])
  const seats = await pool.query('SELECT booking_id, seat_id FROM booked_seats WHERE booking_id IS NOT NULL')
  assert.deepEqual(seats.rows, [{ booking_id: booking.bookingId, seat_id: 'D1' }])
  assert.equal((await post('/bookings/validate')).status, 409)
  const events: Show[] = await (await fetch(api + '/events')).json()
  assert.ok(events.find((event) => event.id === 'sundown')?.unavailable.includes('D1'))
  t.diagnostic('D1: 2 reviews passed, 1 confirmed (201), 1 conflict (409), 1 booking saved.')
})

test('a conflict rolls back the entire group and seats are scoped to one event', async (t) => {
  const { api, pool } = await startApi(t)
  const book = (eventId: string, seats: string[]) => fetch(api + '/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventId, seats }),
  })
  assert.equal((await book('sundown', ['D2'])).status, 201)
  const conflict = await book('sundown', ['D1', 'D2', 'D3'])
  assert.equal(conflict.status, 409)
  assert.deepEqual((await conflict.json()).unavailable, ['D2'])
  assert.equal((await pool.query('SELECT id FROM bookings')).rowCount, 1)
  assert.equal((await book('sundown', ['D1', 'D3'])).status, 201)
  assert.equal((await book('coast', ['D2'])).status, 201)
  assert.equal((await book('sundown', ['A2'])).status, 409)
  assert.equal((await book('sundown', ['B1', 'B1'])).status, 400)
  assert.equal((await book('sundown', ['D1','D2','D3','D4','D5'])).status, 400)
  assert.equal((await book('missing', ['A1'])).status, 404)
  assert.equal((await pool.query('SELECT id FROM bookings')).rowCount, 3)
})
