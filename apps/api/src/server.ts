import { createApp } from './app.ts'
import { createPool } from './database.ts'

const app = createApp(createPool(), Number(process.env.SCALEPASS_HOLD_SECONDS ?? 300))

app.listen(4000, '127.0.0.1', (error) => {
  if (error) throw error
  console.log('Events API running at http://127.0.0.1:4000/api/events')
})
