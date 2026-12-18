import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'
import type { BookingRequest, ConfirmedBooking, SeatHold, Show } from '../../../packages/types/event.ts'

// RTK Query owns the list returned by Express, including loading and error state.
export const eventsApi = createApi({
  baseQuery: fetchBaseQuery({ baseUrl: '/api/' }),
  tagTypes: ['Events'],
  endpoints: (builder) => ({
    getEvents: builder.query<Show[], void>({
      query: () => 'events',
      providesTags: ['Events'],
    }),
    createHold: builder.mutation<SeatHold, BookingRequest>({
      query: (body) => ({ url: 'holds', method: 'POST', body }),
      invalidatesTags: (hold, error) => hold || error?.status === 409 ? ['Events'] : [],
    }),
    releaseHold: builder.mutation<void, string>({
      query: (holdToken) => ({ url: 'holds/release', method: 'POST', body: { holdToken } }),
      invalidatesTags: ['Events'],
    }),
    confirmBooking: builder.mutation<ConfirmedBooking, BookingRequest & { holdToken: string }>({
      query: (body) => ({ url: 'bookings', method: 'POST', body }),
      invalidatesTags: ['Events'],
    }),
  }),
})

export const { useGetEventsQuery, useCreateHoldMutation, useReleaseHoldMutation, useConfirmBookingMutation } = eventsApi
