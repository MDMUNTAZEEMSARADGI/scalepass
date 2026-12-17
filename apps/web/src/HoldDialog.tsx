import { useEffect, useRef, useState } from 'react'
import { Clock3, X } from 'lucide-react'
import type { SeatHold } from '../../../packages/types/event.ts'
import { useConfirmBookingMutation, useReleaseHoldMutation } from './eventsApi.ts'
import { rupees } from './currency.ts'

interface Props {
  showName: string
  hold?: SeatHold
  holdError: unknown
  onClose: () => void
  refreshSeats: () => void
}

function requestError(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error) {
    const data = error.data
    if (data && typeof data === 'object' && 'message' in data && typeof data.message === 'string') {
      return data.message
    }
  }
  return 'Couldn’t verify the request. Check the seat map before trying again.'
}

function useCountdown(hold?: SeatHold) {
  const [seconds, setSeconds] = useState<number | null>(null)
  useEffect(() => {
    if (!hold) return
    // Use the remaining duration from PostgreSQL, even if the user's clock is off.
    const duration = Date.parse(hold.expiresAt) - Date.parse(hold.serverTime)
    const deadline = Date.now() + duration
    function tick() {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setSeconds(remaining)
      if (!remaining) window.clearInterval(timer)
    }
    const timer = window.setInterval(tick, 500)
    tick()
    return () => window.clearInterval(timer)
  }, [hold])
  return seconds
}

export function HoldDialog({ showName, hold, holdError, onClose, refreshSeats }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [confirm, booking] = useConfirmBookingMutation()
  const [release, cancellation] = useReleaseHoldMutation()
  const seconds = useCountdown(hold)
  const expired = seconds === 0 && !booking.isSuccess && !booking.isLoading
  const error = holdError || booking.error
  const busy = (!hold && !holdError) || booking.isLoading || cancellation.isLoading
  const quote = booking.data ?? hold

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  useEffect(() => {
    if (expired) refreshSeats()
  }, [expired, refreshSeats])

  async function leave() {
    if (busy) return
    if (hold && !expired && !booking.isSuccess && !cancellation.isError) {
      const result = await release(hold.holdToken)
      if (result.error) return
    }
    onClose()
  }

  function renderStatus() {
    if (booking.data) {
      return <p role="status" className="my-5 text-sm text-slate-600">
        Booking ID <code className="break-all">{booking.data.bookingId}</code>
      </p>
    }
    if (cancellation.isError) {
      return <p role="alert" className="my-5 text-red-700">Couldn’t verify the release. Any remaining hold will expire automatically.</p>
    }
    if (error) return <p role="alert" className="my-5 text-red-700">{requestError(error)}</p>
    if (expired) {
      return <p role="alert" className="my-5">Your seats are no longer reserved. Check the map and choose again.</p>
    }
    if (!hold || seconds === null) return <p role="status" className="my-5">Holding your seats…</p>
    return <>
      <div className="my-5 flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-amber-900">
        <Clock3 size={18} /> Held for you
        <strong role="timer" className="ml-auto tabular-nums">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        </strong>
      </div>
      <p className="mb-4 text-sm text-slate-600">Confirm before time runs out. No payment will be taken.</p>
      <button className="primary w-full" disabled={busy}
        onClick={() => confirm({ eventId: hold.eventId, seats: hold.seats, holdToken: hold.holdToken })}>
        {booking.isLoading ? 'Confirming…' : 'Confirm booking'}
      </button>
    </>
  }

  return <dialog ref={dialog} aria-labelledby="hold-title"
    onCancel={(event) => { event.preventDefault(); void leave() }}>
    <button disabled={busy} onClick={leave} aria-label="Close review" className="float-right p-1">
      <X size={20} />
    </button>
    <h2 id="hold-title">{booking.isSuccess ? 'Booking confirmed' : expired ? 'Hold expired' : 'Your selection'}</h2>
    <h3 className="font-bold">{showName}</h3>
    {quote && <>
      <p className="my-3">Seats {quote.seats.join(', ')}</p>
      <strong>{quote.seats.length} × {rupees.format(quote.priceInRupees)} = {rupees.format(quote.totalInRupees)}</strong>
    </>}
    {renderStatus()}
    <button disabled={busy} className="link mt-4 w-full" onClick={leave}>
      {cancellation.isLoading ? 'Releasing…'
        : hold && !expired && !booking.isSuccess && !cancellation.isError ? 'Release seats' : 'Back to seats'}
    </button>
  </dialog>
}
