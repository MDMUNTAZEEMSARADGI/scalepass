import { randomUUID } from 'node:crypto'
import type { Show } from '../../../packages/types/event.ts'
import type { RedisClient } from './redis.ts'

type Snapshot = { events: Show[], nextExpiry: Date | null }
type Response = { events: Show[], status: 'HIT' | 'MISS' | 'BYPASS' }

// A writer may invalidate the list while a slow PostgreSQL read is in progress.
// Check the version and publish in one Redis operation so the old read cannot undo that write.
const publishIfCurrent = `
  local version = redis.call('GET', KEYS[2]) or ''
  if version ~= ARGV[1] then return 0 end
  redis.call('SET', KEYS[1], ARGV[2], 'PXAT', ARGV[3])
  return 1
`

function parseEvents(value: string | null): Show[] | null {
  if (!value) return null
  try {
    const events = JSON.parse(value)
    if (Array.isArray(events) && events.every((event) =>
      typeof event?.id === 'string' && typeof event.name === 'string' &&
      typeof event.venue === 'string' && typeof event.startsAt === 'string' &&
      Number.isFinite(event.priceInRupees) &&
      Array.isArray(event.held) && Array.isArray(event.unavailable))) {
      return events
    }
  } catch {
    // Malformed cache entries are misses. Only PostgreSQL errors should fail a read.
  }
  return null
}

export function createEventCache(
  redis: RedisClient,
  load: () => Promise<Snapshot>,
  ttlSeconds = 30,
  key = 'scalepass:cache:events:v1',
) {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 3600) {
    throw new Error('SCALEPASS_EVENT_CACHE_SECONDS must be an integer from 1 to 3600.')
  }
  const versionKey = key + ':version'
  const pending = new Map<string, Promise<Response>>()

  async function fill(version: string): Promise<Response> {
    const deadline = Date.now() + ttlSeconds * 1000
    const { events, nextExpiry } = await load()
    // Expiry is a seat change that happens without an API write.
    const expiresAt = Math.min(deadline, nextExpiry?.getTime() ?? deadline)
    try {
      const stored = await redis.eval(publishIfCurrent, {
        keys: [key, versionKey],
        arguments: [version, JSON.stringify(events), String(expiresAt)],
      })
      return { events, status: stored === 1 ? 'MISS' : 'BYPASS' }
    } catch {
      return { events, status: 'BYPASS' }
    }
  }

  async function read(): Promise<Response> {
    let values: (string | null)[]
    try {
      values = await redis.mGet([key, versionKey])
    } catch {
      return { events: (await load()).events, status: 'BYPASS' }
    }

    const events = parseEvents(values[0])
    if (events) return { events, status: 'HIT' }

    // Concurrent readers on this API instance share one query per version.
    const version = values[1] ?? ''
    const existing = pending.get(version)
    if (existing) return existing
    const request = fill(version).finally(() => pending.delete(version))
    pending.set(version, request)
    return request
  }

  async function invalidate() {
    try {
      await redis.multi()
        .del(key)
        .set(versionKey, randomUUID(), { EX: ttlSeconds + 1 })
        .exec()
    } catch {
      // The database already committed. Never report a successful booking as failed.
      console.warn('Event cache invalidation failed. The previous snapshot will expire automatically.')
    }
  }

  return { read, invalidate }
}

export type EventCache = ReturnType<typeof createEventCache>
