import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'
import type { BookingQuote, BookingRequest, ConfirmedBooking, Show } from '../../../packages/types/event.ts'

// RTK Query owns the list returned by Express, including loading and error state.
export const eventsApi = createApi({
  baseQuery: fetchBaseQuery({ baseUrl: '/api/' }),
  tagTypes: ['Events'],
  endpoints: (builder) => ({
    getEvents: builder.query<Show[], void>({
      query: () => 'events',
      providesTags: ['Events'],
    }),
    validateBooking: builder.mutation<BookingQuote, BookingRequest>({
      query: (body) => ({ url: 'bookings/validate', method: 'POST', body }),
      invalidatesTags: (_result, error) => error?.status === 409 ? ['Events'] : [],
    }),
    confirmBooking: builder.mutation<ConfirmedBooking, BookingRequest>({
      query: (body) => ({ url: 'bookings', method: 'POST', body }),
      invalidatesTags: ['Events'],
    }),
  }),
})

export const { useGetEventsQuery, useValidateBookingMutation, useConfirmBookingMutation } = eventsApi
