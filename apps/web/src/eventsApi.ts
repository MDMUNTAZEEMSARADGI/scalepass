import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'
import type { Show } from '../../../packages/types/event.ts'

// RTK Query owns the list returned by Express, including loading and error state.
export const eventsApi = createApi({
  baseQuery: fetchBaseQuery({ baseUrl: '/api/' }),
  endpoints: (builder) => ({
    getEvents: builder.query<Show[], void>({
      query: () => 'events',
    }),
  }),
})

export const { useGetEventsQuery } = eventsApi
