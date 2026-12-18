import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Show } from '../../../packages/types/event.ts'
import type { RedisClient } from './redis.ts'

type Snapshot = { events: Show[], nextExpiry: Date | null }
type Response = { events: Show[], status: 'HIT' | 'MISS' | 'COALESCED' | 'BYPASS' }

const leaseMs = 2000
const maxWaitMs = 2500

// An expired lease may already belong to another server. Never delete it by key alone.
const releaseIfOwner = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
  end
  return 0
`

// A writer may invalidate the list while a slow PostgreSQL read is in progress.
// Check the version and publish in one Redis operation so the old read cannot undo that write.
const publishIfCurrent = `
  local version = redis.call('GET', KEYS[2]) or ''
  if version ~= ARGV[1] then return 0 end
  if ARGV[4] ~= '' and redis.call('GET', KEYS[3]) ~= ARGV[4] then return 0 end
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
  coordination: 'redis' | 'local' = 'redis',
) {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 3600) {
    throw new Error('SCALEPASS_EVENT_CACHE_SECONDS must be an integer from 1 to 3600.')
  }
  const versionKey = key + ':version'
  const lockKey = key + ':fill'
  const pending = new Map<string, Promise<Response>>()

  async function fill(version: string, owner: string): Promise<Response> {
    const deadline = Date.now() + ttlSeconds * 1000
    const { events, nextExpiry } = await load()
    // Expiry is a seat change that happens without an API write.
    const expiresAt = Math.min(deadline, nextExpiry?.getTime() ?? deadline)
    try {
      const stored = await redis.eval(publishIfCurrent, {
        keys: [key, versionKey, lockKey],
        arguments: [version, JSON.stringify(events), String(expiresAt), owner],
      })
      return { events, status: stored === 1 ? 'MISS' : 'BYPASS' }
    } catch {
      return { events, status: 'BYPASS' }
    }
  }

  async function bypass(): Promise<Response> {
    return { events: (await load()).events, status: 'BYPASS' }
  }

  async function coordinate(version: string): Promise<Response> {
    // The k6 baseline can run the previous, per-instance strategy.
    if (coordination === 'local') return fill(version, '')

    const owner = randomUUID()
    const stopAt = Date.now() + maxWaitMs
    let acquired = false
    let backoff = 10
    try {
      while (Date.now() < stopAt) {
        let values: (string | null)[]
        try {
          acquired = await redis.set(lockKey, owner, { NX: true, PX: leaseMs }) === 'OK'
          // Another owner might have published between our first miss and SET NX.
          values = await redis.mGet([key, versionKey])
        } catch {
          return bypass()
        }

        const events = parseEvents(values[0])
        if (events) return { events, status: 'COALESCED' }
        if ((values[1] ?? '') !== version) return bypass()
        // Await the query and publish before releasing the lease in finally.
        if (acquired) return await fill(version, owner)
        await delay(backoff + Math.floor(Math.random() * 10))
        backoff = Math.min(100, backoff * 2)
      }
      return bypass()
    } finally {
      if (acquired) {
        await redis.eval(releaseIfOwner, { keys: [lockKey], arguments: [owner] })
          .catch(() => console.warn('Cache fill lease will expire automatically.'))
      }
    }
  }

  async function read(): Promise<Response> {
    let values: (string | null)[]
    try {
      values = await redis.mGet([key, versionKey])
    } catch {
      return share('offline', bypass)
    }

    const events = parseEvents(values[0])
    if (events) return { events, status: 'HIT' }

    // Concurrent readers on this API instance share one query per version.
    const version = values[1] ?? ''
    return share(version, () => coordinate(version))
  }

  async function share(version: string, start: () => Promise<Response>): Promise<Response> {
    const existing = pending.get(version)
    if (existing) {
      const result = await existing
      return result.status === 'BYPASS' ? result : { events: result.events, status: 'COALESCED' }
    }
    const request = start().finally(() => {
      if (pending.get(version) === request) pending.delete(version)
    })
    pending.set(version, request)
    return request
  }

  async function invalidate() {
    // Even without Redis, new requests here must not join a pre-write read.
    pending.delete('offline')
    try {
      await redis.multi()
        .del([key, lockKey])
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
