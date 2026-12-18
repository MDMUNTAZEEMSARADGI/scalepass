import { createApp } from './app.ts'
import { createPool } from './database.ts'
import { getEventSnapshot } from './bookings.ts'
import { createEventCache } from './eventCache.ts'
import { createHoldLimiter } from './rateLimit.ts'
import { createRedis } from './redis.ts'

function optionalNumber(value: string | undefined) {
  return value === undefined ? undefined : Number(value)
}

const redis = createRedis()
const limitHolds = createHoldLimiter(redis, {
  limit: optionalNumber(process.env.SCALEPASS_HOLD_LIMIT),
  windowSeconds: optionalNumber(process.env.SCALEPASS_RATE_WINDOW_SECONDS),
})
const pool = createPool()
const cache = createEventCache(redis, () => getEventSnapshot(pool), optionalNumber(process.env.SCALEPASS_EVENT_CACHE_SECONDS))
const app = createApp(pool, limitHolds, cache, optionalNumber(process.env.SCALEPASS_HOLD_SECONDS))

// The rest of the API can start while Redis connects or recovers.
redis.connect().catch((error) => console.error('Redis unavailable:', error.message))

app.listen(4000, '127.0.0.1', (error) => {
  if (error) throw error
  console.log('Events API running at http://127.0.0.1:4000/api/events')
})
