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
  for (const file of ['001-bookings.sql', '002-seat-holds.sql']) {
    const sql = await readFile(new URL('../db/' + file, import.meta.url), 'utf8')
    await pool.query(sql)
  }
}
