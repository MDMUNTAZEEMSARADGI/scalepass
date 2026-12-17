import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'
import type { BookingQuote, BookingRequest, Show } from '../../../packages/types/event.ts'

// RTK Query owns the list returned by Express, including loading and error state.
export const eventsApi = createApi({
  baseQuery: fetchBaseQuery({ baseUrl: '/api/' }),
  endpoints: (builder) => ({
    getEvents: builder.query<Show[], void>({
      query: () => 'events',
    }),
    validateBooking: builder.mutation<BookingQuote, BookingRequest>({
      query: (body) => ({ url: 'bookings/validate', method: 'POST', body }),
    }),
  }),
})

export const { useGetEventsQuery, useValidateBookingMutation } = eventsApi
