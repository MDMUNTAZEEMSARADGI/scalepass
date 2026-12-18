import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { BookingRequest, ConfirmedBooking, SeatHold, Show } from '../../../packages/types/event.ts'

export async function getEventSnapshot(pool: Pool, eventId?: string) {
  // Read the map and its earliest possible time-based change in the same snapshot.
  const { rows } = await pool.query<Show & { nextExpiry: Date | null }>(`
    SELECT e.id, e.name, e.venue, e.starts_at AS "startsAt",
           e.price_in_rupees AS "priceInRupees",
           ARRAY(SELECT seat_id FROM booked_seats WHERE event_id = e.id
                 AND hold_token IS NULL ORDER BY seat_id) AS unavailable,
           ARRAY(SELECT seat_id FROM booked_seats WHERE event_id = e.id
                 AND hold_until > statement_timestamp() ORDER BY seat_id) AS held,
           (SELECT MIN(hold_until) FROM booked_seats
            WHERE hold_until > statement_timestamp()) AS "nextExpiry"
    FROM events e
    WHERE ($1::text IS NULL OR e.id = $1)
    ORDER BY e.starts_at, e.id
  `, [eventId ?? null])
  return {
    events: rows.map(({ nextExpiry, ...show }) => show),
    nextExpiry: rows[0]?.nextExpiry ?? null,
  }
}

type Outcome =
  | { status: 201, body: ConfirmedBooking | SeatHold }
  | { status: 404 | 409, body: { message: string, unavailable?: string[] } }

export function conflict(unavailable: string[]): Outcome {
  return {
    status: 409,
    body: { message: `Please replace unavailable seats: ${unavailable.join(', ')}.`, unavailable },
  }
}

// A partial success must roll back the whole group, including any new booking.
async function transaction(pool: Pool, run: (client: PoolClient) => Promise<Outcome>) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query(result.status === 201 ? 'COMMIT' : 'ROLLBACK')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

// Both holds and direct bookings can take a free seat or replace an expired hold.
// A sold row has a NULL deadline, so it never passes the WHERE condition.
async function claimSeats(client: PoolClient, { eventId, seats }: BookingRequest,
  claim: { bookingId: string } | { token: string, seconds: number }) {
  const result = await client.query<{ seat_id: string, hold_until: Date }>(`
    INSERT INTO booked_seats (event_id, seat_id, booking_id, hold_token, hold_until)
    SELECT $1, seat, $2, $3, statement_timestamp() + $4 * interval '1 second'
    FROM unnest($5::text[]) AS requested(seat)
    ORDER BY seat
    ON CONFLICT (event_id, seat_id) DO UPDATE
      SET booking_id = EXCLUDED.booking_id, hold_token = EXCLUDED.hold_token,
          hold_until = EXCLUDED.hold_until
      WHERE booked_seats.hold_until <= clock_timestamp()
    RETURNING seat_id, hold_until
  `, [eventId, 'bookingId' in claim ? claim.bookingId : null,
    'token' in claim ? claim.token : null, 'seconds' in claim ? claim.seconds : null, seats])
  const won = new Set(result.rows.map((row) => row.seat_id))
  return {
    unavailable: seats.filter((seat) => !won.has(seat)),
    deadline: result.rows[0]?.hold_until,
  }
}

export function createHold(pool: Pool, selection: BookingRequest, seconds: number) {
  return transaction(pool, async (client) => {
    const { eventId, seats } = selection
    const { rows: [event] } = await client.query(
      'SELECT price_in_rupees FROM events WHERE id = $1', [eventId])
    if (!event) return { status: 404, body: { message: 'Event not found.' } }

    const token = randomUUID()
    const { unavailable, deadline } = await claimSeats(client, selection, { token, seconds })
    if (unavailable.length) return conflict(unavailable)
    const { rows: [clock] } = await client.query('SELECT clock_timestamp() AS now')
    if (deadline <= clock.now) return conflict(seats)
    return {
      status: 201,
      body: {
        eventId, seats, holdToken: token,
        expiresAt: deadline.toISOString(), serverTime: clock.now.toISOString(),
        priceInRupees: event.price_in_rupees, totalInRupees: event.price_in_rupees * seats.length,
      },
    }
  })
}

export function releaseHold(pool: Pool, token: string) {
  // Use the same lock order as confirmation. A retry cannot delete another owner's seats.
  return pool.query(`
    WITH owned AS (
      SELECT event_id, seat_id FROM booked_seats
      WHERE hold_token = $1 ORDER BY seat_id FOR UPDATE
    )
    DELETE FROM booked_seats s USING owned
    WHERE s.event_id = owned.event_id AND s.seat_id = owned.seat_id AND s.hold_token = $1
  `, [token])
}

export function confirmBooking(pool: Pool, selection: BookingRequest & { holdToken?: string }) {
  return transaction(pool, async (client) => {
    const { eventId, seats, holdToken } = selection
    const { rows: [booking] } = await client.query<{ id: string, price: number }>(`
      INSERT INTO bookings (event_id, price_in_rupees)
      SELECT id, price_in_rupees FROM events WHERE id = $1
      RETURNING id, price_in_rupees AS price
    `, [eventId])
    if (!booking) return { status: 404, body: { message: 'Event not found.' } }

    if (holdToken) {
      // Lock in seat order. Check the database clock after any wait for those locks.
      await client.query(`
        SELECT seat_id FROM booked_seats WHERE event_id = $1 AND hold_token = $2
        ORDER BY seat_id FOR UPDATE
      `, [eventId, holdToken])
      const sold = await client.query<{ seat_id: string }>(`
        UPDATE booked_seats SET booking_id = $3, hold_token = NULL, hold_until = NULL
        WHERE event_id = $1 AND hold_token = $2 AND hold_until > statement_timestamp()
        RETURNING seat_id
      `, [eventId, holdToken, booking.id])
      if (sold.rowCount !== seats.length || sold.rows.some((row) => !seats.includes(row.seat_id))) {
        return { status: 409, body: { message: 'This hold expired or does not match. Choose seats again.' } }
      }
    } else {
      const { unavailable } = await claimSeats(client, selection, { bookingId: booking.id })
      if (unavailable.length) return conflict(unavailable)
    }

    return {
      status: 201,
      body: {
        bookingId: booking.id, eventId, seats,
        priceInRupees: booking.price, totalInRupees: booking.price * seats.length,
      },
    }
  })
}
