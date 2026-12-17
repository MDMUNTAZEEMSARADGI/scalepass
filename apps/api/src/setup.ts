import { createPool, setupDatabase } from './database.ts'

const pool = createPool()
try {
  await setupDatabase(pool)
  console.log('ScalePass tables and demo events are ready.')
} finally {
  await pool.end()
}
