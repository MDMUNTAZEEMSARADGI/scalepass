import { app } from './app.ts'

app.listen(4000, '127.0.0.1', (error) => {
  if (error) throw error
  console.log('Events API running at http://127.0.0.1:4000/api/events')
})
