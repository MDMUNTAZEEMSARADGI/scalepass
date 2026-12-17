import express, { type ErrorRequestHandler, type RequestHandler } from 'express'
import type { Pool } from 'pg'
import { MAX_SEATS_PER_BOOKING, rows, seatsPerRow, type BookingQuote } from '../../../packages/types/event.ts'
import { confirmBooking, conflict, getEvents } from './bookings.ts'

const validSeats = new Set(rows.flatMap((row) =>
  Array.from({ length: seatsPerRow }, (_, index) => row + (index + 1)),
))

const validateSelection: RequestHandler = (req, res, next) => {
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
  next()
}

export function createApp(pool: Pool) {
  const app = express()
  app.get('/api/events', async (_req, res) => {
    res.json(await getEvents(pool))
  })

  const parseBody = express.json({ limit: '8kb' })
  app.post('/api/bookings/validate', parseBody, validateSelection, async (req, res) => {
    const { eventId, seats } = req.body
    const [show] = await getEvents(pool, eventId)
    if (!show) {
      return res.status(404).json({ message: 'Event not found.' })
    }
    const unavailable = show.unavailable.filter((seat) => seats.includes(seat))
    if (unavailable.length) {
      return res.status(409).json(conflict(unavailable).body)
    }

    const quote: BookingQuote = {
      eventId, seats,
      priceInRupees: show.priceInRupees,
      totalInRupees: show.priceInRupees * seats.length,
    }
    return res.json(quote)
  })

  app.post('/api/bookings', parseBody, validateSelection, async (req, res) => {
    const result = await confirmBooking(pool, req.body)
    res.status(result.status).json(result.body)
  })

  app.use(handleError)
  return app
}

const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Send a valid JSON object.' })
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body is too large.' })
  }
  console.error('Request failed', error.message)
  return res.status(500).json({ message: 'Unable to complete the request. Refresh to check availability.' })
}
