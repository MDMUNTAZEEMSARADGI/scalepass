import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import type { Server } from 'node:http'
import express from 'express'
import { createApp } from '../src/app.ts'
import { getEventSnapshot } from '../src/bookings.ts'
import { createPool, setupDatabase } from '../src/database.ts'
import { createEventCache, type EventCache } from '../src/eventCache.ts'
import { createHoldLimiter } from '../src/rateLimit.ts'
import { createRedis } from '../src/redis.ts'

const script = await readFile(new URL('./events.k6.js', import.meta.url))
const schema = 'perf_' + randomUUID().replaceAll('-', '')
const pool = createPool(schema)
const clients = [createRedis(false), createRedis(false)]

async function runK6(targets: string[]) {
  const child = spawn('docker', [
    'run', '--rm', '-i',
    'grafana/k6:1.4.2', 'run', '--quiet', '--no-usage-report',
    '-e', 'TARGETS=' + targets.join(','), '-',
  ], { stdio: ['pipe', 'pipe', 'inherit'] })
  let output = ''
  child.stdout.on('data', (data) => { output += data })
  child.stdin.end(script)
  const [code] = await once(child, 'close')
  if (code !== 0) throw new Error(`k6 exited with code ${code}. ${output}`)
  return JSON.parse(output)
}

async function measure(mode: 'uncached' | 'local' | 'redis') {
  const key = `scalepass:perf:${schema}:${mode}`
  let queries = 0
  const servers: Server[] = []
  const targets: string[] = []
  const load = () => {
    queries++
    return getEventSnapshot(pool)
  }

  try {
    for (const redis of clients) {
      const cache: EventCache = mode === 'uncached'
        ? { read: async () => ({ events: (await load()).events, status: 'BYPASS' }), invalidate: async () => {} }
        : createEventCache(redis, load, 30, key, mode)
      // Only GET /api/events is reachable through these temporary loopback ports.
      const api = createApp(pool, createHoldLimiter(redis), cache)
      const server = express().get('/api/events', api).listen(0, '127.0.0.1')
      servers.push(server)
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Missing test port')
      targets.push('http://host.docker.internal:' + address.port)
    }
    console.log(`Running ${mode}: 20 virtual users × 10 event reads`)
    const metrics = await runK6(targets)
    return { mode, queries, ...metrics }
  } finally {
    for (const server of servers) server.close()
  }
}

try {
  await pool.query(`CREATE SCHEMA ${schema}`)
  await setupDatabase(pool)
  for (const client of clients) await client.connect()
  const results = []
  for (const mode of ['uncached', 'local', 'redis'] as const) {
    results.push(await measure(mode))
  }
  console.table(results)
  const distributed = results.find((result) => result.mode === 'redis')
  if (distributed.queries !== 1 || distributed.misses !== 1 || distributed.bypasses !== 0) {
    throw new Error('Expected one shared Redis fill and no bypasses during this short read-only run.')
  }
} finally {
  for (const client of clients) {
    if (client.isOpen) client.destroy()
  }
  try {
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
  } finally {
    await pool.end()
  }
}
