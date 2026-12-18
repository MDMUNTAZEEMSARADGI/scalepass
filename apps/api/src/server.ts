import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadEnvFile } from 'node:process'
import { createApp } from './app.ts'
import { createPool } from './database.ts'
import { getEventSnapshot } from './bookings.ts'
import { createEventCache } from './eventCache.ts'
import { createHoldLimiter } from './rateLimit.ts'
import { createRedis } from './redis.ts'

const profile = process.argv[2] ?? 'local'
if (!['local', 'development', 'staging', 'production'].includes(profile)) {
  throw new Error('Choose local, development, staging or production.')
}
const file = resolve(import.meta.dirname, '../../..', '.env.' + profile)
if (existsSync(file)) loadEnvFile(file)

// Deployed environments can inject secrets directly. Never silently use local defaults there.
for (const name of ['SCALEPASS_DATABASE_URL', 'SCALEPASS_REDIS_URL']) {
  const value = process.env[name]
  if (profile === 'local' && value === undefined) continue
  if (!value?.trim() || value.startsWith('REPLACE_')) {
    throw new Error(`Set ${name} for ${profile} before starting the API.`)
  }
}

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
if (process.env.SCALEPASS_TRUST_PROXY === '1') app.set('trust proxy', 1)

// The rest of the API can start while Redis connects or recovers.
redis.connect().catch((error) => console.error('Redis unavailable:', error.message))

const host = process.env.SCALEPASS_HOST ?? '127.0.0.1'
app.listen(4000, host, (error) => {
  if (error) throw error
  console.log(`Events API listening on ${host}:4000`)
})
