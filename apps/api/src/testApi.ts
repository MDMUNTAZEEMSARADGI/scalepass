import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { Server } from 'node:http'
import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { createApp } from './app.ts'
import { createPool, setupDatabase } from './database.ts'
import { getEventSnapshot } from './bookings.ts'
import { createEventCache } from './eventCache.ts'
import { createHoldLimiter, type HoldLimits } from './rateLimit.ts'
import { createRedis } from './redis.ts'

export async function startApi(t: TestContext, limits: HoldLimits = {}) {
  // Both the Postgres schema and Redis keys are isolated from the local demo.
  const schema = 'test_' + randomUUID().replaceAll('-', '')
  const prefix = 'scalepass:rate:test:' + schema
  const cacheKey = 'scalepass:cache:test:' + schema
  const pool = createPool(schema)
  const servers: Server[] = []
  const clients: ReturnType<typeof createRedis>[] = []
  t.after(async () => {
    for (const server of servers) server.close()
    for (const client of clients) {
      if (client.isOpen) client.destroy()
    }
    // Rate keys expire naturally. Never clear a shared Redis database.
    try {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    } finally {
      await pool.end()
    }
  })
  await pool.query(`CREATE SCHEMA ${schema}`)
  await setupDatabase(pool)

  async function startInstance() {
    const redis = createRedis(false)
    clients.push(redis)
    await redis.connect()
    const limiter = createHoldLimiter(redis, { ...limits, prefix })
    const cache = createEventCache(redis, () => getEventSnapshot(pool), 30, cacheKey)
    const server = createApp(pool, limiter, cache).listen(0, '127.0.0.1')
    servers.push(server)
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    return { api: 'http://127.0.0.1:' + address.port + '/api', redis }
  }

  return { ...await startInstance(), pool, prefix, cacheKey, startInstance }
}
