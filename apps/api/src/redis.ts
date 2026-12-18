import { createClient } from 'redis'

export function createRedis(reconnect = true) {
  const client = createClient({
    url: process.env.SCALEPASS_REDIS_URL ?? 'redis://127.0.0.1:56379',
    socket: { connectTimeout: 2000, reconnectStrategy: reconnect ? undefined : false },
    disableOfflineQueue: true,
    commandOptions: { timeout: 1000 },
  })
  client.on('error', (error) => console.error('Redis connection error:', error.message))
  return client
}

export type RedisClient = ReturnType<typeof createRedis>
