import type { RequestHandler } from 'express'
import { createClient } from 'redis'

export function createRedis(reconnect = true) {
  const client = createClient({
    url: process.env.SCALEPASS_REDIS_URL ?? 'redis://127.0.0.1:56379',
    socket: { connectTimeout: 2000, reconnectStrategy: reconnect ? undefined : false },
    disableOfflineQueue: true,
    commandOptions: { timeout: 1000 },
  })
  client.on('error', (error) => console.error('Redis connection error:', error.message))
  return client
}

// Redis runs the entire script atomically, even when several API instances call it.
// Only the first request starts the timer. Further attempts never extend the window.
const countAttempt = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
  end
  return {count, redis.call('PTTL', KEYS[1])}
`

export interface HoldLimits {
  limit?: number
  windowSeconds?: number
  prefix?: string
}

export function createHoldLimiter(
  redis: ReturnType<typeof createRedis>,
  { limit = 5, windowSeconds = 60, prefix = 'scalepass:rate:holds' }: HoldLimits = {},
): RequestHandler {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('SCALEPASS_HOLD_LIMIT must be a positive integer.')
  }
  if (!Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > 86400) {
    throw new Error('SCALEPASS_RATE_WINDOW_SECONDS must be an integer from 1 to 86400.')
  }

  return async (req, res, next) => {
    // Express uses the socket address by default. Never read client-supplied IP headers here.
    const key = `${prefix}:${req.ip}`
    let counter: [number, number]
    try {
      counter = await redis.eval(countAttempt, {
        keys: [key], arguments: [String(windowSeconds)],
      }) as [number, number]
    } catch {
      // Keep existing bookings and releases usable without admitting unchecked new holds.
      res.set('Retry-After', '5')
      return res.status(503).json({
        message: 'New seat holds are temporarily unavailable. Please try again in 5 seconds.',
        retryAfterSeconds: 5,
      })
    }

    const [attempts, ttl] = counter
    const seconds = Math.max(1, Math.ceil(ttl / 1000))
    res.set({
      'RateLimit-Limit': String(limit),
      'RateLimit-Remaining': String(Math.max(0, limit - attempts)),
      'RateLimit-Reset': String(seconds),
    })
    if (attempts > limit) {
      res.set('Retry-After', String(seconds))
      return res.status(429).json({
        message: `Too many hold attempts. Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`,
        retryAfterSeconds: seconds,
      })
    }
    next()
  }
}
