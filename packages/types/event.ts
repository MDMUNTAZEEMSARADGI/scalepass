export interface Show {
  id: string
  name: string
  venue: string
  startsAt: string
  priceInRupees: number
  unavailable: string[]
  held: string[]
}

export const rows = ['A', 'B', 'C', 'D', 'E', 'F']
export const seatsPerRow = 10
export const MAX_SEATS_PER_BOOKING = 4

export interface BookingRequest {
  eventId: string
  seats: string[]
}

export interface BookingQuote extends BookingRequest {
  priceInRupees: number
  totalInRupees: number
}

export interface ConfirmedBooking extends BookingQuote {
  bookingId: string
}

export interface SeatHold extends BookingQuote {
  holdToken: string
  expiresAt: string
  serverTime: string
}
