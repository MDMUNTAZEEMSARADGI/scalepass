import express, { type ErrorRequestHandler } from 'express'
import {
  MAX_SEATS_PER_BOOKING, rows, seatsPerRow, type BookingQuote, type Show,
} from '../../../packages/types/event.ts'

// This sample data will move to PostgreSQL in the database lesson.
const events: Show[] = [
  {
    id: 'sundown', name: 'Sundown Sessions', venue: 'Phoenix Marketcity',
    startsAt: '2027-01-16T18:00:00+05:30', priceInRupees: 1200,
    unavailable: ['A2', 'A3', 'A7', 'A8', 'B4', 'B5', 'C1', 'C2', 'C6', 'C7', 'D8', 'E3', 'E4', 'F9', 'F10'],
  },
  {
    id: 'orbit', name: 'After Hours', venue: 'The Humming Tree',
    startsAt: '2027-01-23T20:00:00+05:30', priceInRupees: 950,
    unavailable: ['A1', 'A2', 'A3', 'B2', 'B3', 'B4', 'B6', 'B8', 'C3', 'C4', 'D6', 'D7', 'E10'],
  },
  {
    id: 'coast', name: 'Coastal Echoes', venue: 'Bangalore Palace',
    startsAt: '2027-02-07T17:30:00+05:30', priceInRupees: 1500,
    unavailable: ['A5', 'A6', 'B1', 'B7', 'C3', 'D4', 'D5', 'D7', 'F2', 'F3'],
  },
]

export const app = express()
app.get('/api/events', (_req, res) => {
  res.json(events)
})

const validSeats = new Set(rows.flatMap((row) =>
  Array.from({ length: seatsPerRow }, (_, index) => row + (index + 1)),
))

app.post('/api/bookings/validate', express.json({ limit: '8kb' }), (req, res) => {
  const { eventId, seats } = req.body ?? {}
  if (typeof eventId !== 'string' || !eventId.trim()) {
    return res.status(400).json({ message: 'Provide an event ID.' })
  }
  if (!Array.isArray(seats) || seats.length < 1 || seats.length > MAX_SEATS_PER_BOOKING) {
    return res.status(400).json({ message: `Select between 1 and ${MAX_SEATS_PER_BOOKING} seats.` })
  }
  if (seats.some((seat) => typeof seat !== 'string' || !validSeats.has(seat))) {
    return res.status(400).json({ message: 'Choose valid seats from the seat map.' })
  }
  if (new Set(seats).size !== seats.length) {
    return res.status(400).json({ message: 'Choose each seat only once.' })
  }

  const show = events.find((event) => event.id === eventId)
  if (!show) {
    return res.status(404).json({ message: 'Event not found.' })
  }
  const unavailable = seats.filter((seat) => show.unavailable.includes(seat))
  if (unavailable.length) {
    return res.status(409).json({ message: `Please replace unavailable seats: ${unavailable.join(', ')}.` })
  }

  // Review only. A future reservation must recheck availability atomically.
  const quote: BookingQuote = {
    eventId, seats,
    priceInRupees: show.priceInRupees,
    totalInRupees: show.priceInRupees * seats.length,
  }
  return res.json(quote)
})

const handleBodyError: ErrorRequestHandler = (error, _req, res, next) => {
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Send a valid JSON object.' })
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body is too large.' })
  }
  next(error)
}
app.use(handleBodyError)
