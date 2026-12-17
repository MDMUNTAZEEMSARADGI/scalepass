export interface Show {
  id: string
  name: string
  venue: string
  startsAt: string
  priceInRupees: number
  unavailable: string[]
}

export const rows = ['A', 'B', 'C', 'D', 'E', 'F']
export const seatsPerRow = 10
