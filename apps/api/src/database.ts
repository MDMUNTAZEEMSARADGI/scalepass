import { readFile } from 'node:fs/promises'
import { Pool } from 'pg'

export function createPool(schema = 'public') {
  const pool = new Pool({
    connectionString: process.env.SCALEPASS_DATABASE_URL ??
      'postgresql://scalepass:scalepass_local@127.0.0.1:55432/scalepass',
    options: `-c search_path=${schema}`,
    connectionTimeoutMillis: 5000,
  })
  pool.on('error', (error) => console.error('PostgreSQL connection error', error.message))
  return pool
}

export async function setupDatabase(pool: Pool) {
  const sql = await readFile(new URL('../db/001-bookings.sql', import.meta.url), 'utf8')
  await pool.query(sql)
}
