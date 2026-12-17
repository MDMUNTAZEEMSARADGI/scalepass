import express from 'express'
import type { Show } from '../../../packages/types/event.ts'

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
