import { createApp } from './app.ts'
import { createPool } from './database.ts'

const app = createApp(createPool())

app.listen(4000, '127.0.0.1', (error) => {
  if (error) throw error
  console.log('Events API running at http://127.0.0.1:4000/api/events')
})
