import type { Pool } from 'pg'
import type { BookingRequest, ConfirmedBooking, Show } from '../../../packages/types/event.ts'

export async function getEvents(pool: Pool, eventId?: string) {
  const { rows } = await pool.query<Show>(`
    SELECT e.id, e.name, e.venue, e.starts_at AS "startsAt",
           e.price_in_rupees AS "priceInRupees",
           ARRAY(SELECT seat_id FROM booked_seats WHERE event_id = e.id ORDER BY seat_id) AS unavailable
    FROM events e
    WHERE ($1::text IS NULL OR e.id = $1)
    ORDER BY e.starts_at, e.id
  `, [eventId ?? null])
  return rows
}

type Outcome =
  | { status: 201, body: ConfirmedBooking }
  | { status: 404 | 409, body: { message: string, unavailable?: string[] } }

export function conflict(unavailable: string[]): Outcome {
  return {
    status: 409,
    body: { message: `Please replace unavailable seats: ${unavailable.join(', ')}.`, unavailable },
  }
}

export async function confirmBooking(pool: Pool, { eventId, seats }: BookingRequest): Promise<Outcome> {
  // Every statement in this transaction must use the same connection.
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: [booking] } = await client.query<{ id: string, price: number }>(`
      INSERT INTO bookings (event_id, price_in_rupees)
      SELECT id, price_in_rupees FROM events WHERE id = $1
      RETURNING id, price_in_rupees AS price
    `, [eventId])
    if (!booking) {
      await client.query('ROLLBACK')
      return { status: 404, body: { message: 'Event not found.' } }
    }

    // Claim seats in a consistent order, even when two users select them in reverse.
    // The primary key decides ownership. RETURNING includes only the seats we won.
    const claimed = await client.query<{ seat_id: string }>(`
      INSERT INTO booked_seats (event_id, seat_id, booking_id)
      SELECT $1, seat, $2 FROM unnest($3::text[]) AS requested(seat)
      ORDER BY seat
      ON CONFLICT (event_id, seat_id) DO NOTHING
      RETURNING seat_id
    `, [eventId, booking.id, seats])

    if (claimed.rowCount !== seats.length) {
      await client.query('ROLLBACK')
      const won = new Set(claimed.rows.map((row) => row.seat_id))
      return conflict(seats.filter((seat) => !won.has(seat)))
    }

    await client.query('COMMIT')
    return {
      status: 201,
      body: {
        bookingId: booking.id, eventId, seats,
        priceInRupees: booking.price, totalInRupees: booking.price * seats.length,
      },
    }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
