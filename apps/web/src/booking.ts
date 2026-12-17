import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import { MAX_SEATS_PER_BOOKING } from '../../../packages/types/event.ts'

interface Booking {
  eventId: string | null
  seats: string[]
}

const initialState: Booking = { eventId: null, seats: [] }

// Only the customer's draft belongs here. Prices and availability stay in RTK Query.
const booking = createSlice({
  name: 'booking',
  initialState,
  reducers: {
    chooseEvent(state, action: PayloadAction<string>) {
      if (state.eventId === action.payload) return
      state.eventId = action.payload
      state.seats = []
    },
    toggleSeat(state, action: PayloadAction<string>) {
      const seat = action.payload
      if (state.seats.includes(seat)) {
        state.seats = state.seats.filter((id) => id !== seat)
      } else if (state.seats.length < MAX_SEATS_PER_BOOKING) {
        state.seats.push(seat)
      }
    },
    clearSeats(state) {
      state.seats = []
    },
  },
})

export const { chooseEvent, toggleSeat, clearSeats } = booking.actions
export default booking.reducer
