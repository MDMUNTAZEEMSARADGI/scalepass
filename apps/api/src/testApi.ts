import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { createApp } from './app.ts'
import { createPool, setupDatabase } from './database.ts'

export async function startApi(t: TestContext) {
  // Every test gets its own schema, with no fallback to the demo tables.
  const schema = 'test_' + randomUUID().replaceAll('-', '')
  const pool = createPool(schema)
  const server = createApp(pool).listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    try {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    } finally {
      await pool.end()
    }
  })
  await once(server, 'listening')
  await pool.query(`CREATE SCHEMA ${schema}`)
  await setupDatabase(pool)
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return { api: 'http://127.0.0.1:' + address.port + '/api', pool }
}
