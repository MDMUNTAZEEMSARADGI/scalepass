import { useRef } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { ArrowRight, CalendarDays, Check, MapPin, Ticket, X } from 'lucide-react'
import { MAX_SEATS_PER_BOOKING, rows, seatsPerRow, type Show } from '../../../packages/types/event.ts'
import { useConfirmBookingMutation, useGetEventsQuery, useValidateBookingMutation } from './eventsApi.ts'
import { chooseEvent, clearSeats, toggleSeat } from './booking.ts'
import type { RootState } from './store.ts'

const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 0,
})
const date = new Intl.DateTimeFormat('en-IN', {
  weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata',
})
const time = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
})

export function App() {
  const { data, isLoading, isError, refetch } = useGetEventsQuery()

  return <>
    <header>
      <div className="wrap flex items-center justify-between">
        <div className="brand flex items-center gap-2">
          <Ticket size={32} strokeWidth={2.6} className="-rotate-12 text-violet-600" />
          ScalePass
        </div>
        <span className="flex items-center gap-2 text-sm font-semibold">
          <MapPin size={17} /> Bengaluru
        </span>
      </div>
    </header>
    <main className="wrap">
      {isLoading ? <p role="status">Loading events…</p>
        : isError ? <p role="alert">Couldn’t load events. <button className="link" onClick={() => refetch()}>Try again</button></p>
        : data?.length ? <BookingPage events={data} />
        : <p>No events scheduled.</p>}
    </main>
  </>
}

function BookingPage({ events }: { events: Show[] }) {
  const dispatch = useDispatch()
  const { eventId, seats } = useSelector((state: RootState) => state.booking)
  const show = events.find((event) => event.id === eventId) ?? events[0]
  const total = rupees.format(show.priceInRupees * seats.length)
  const atLimit = seats.length >= MAX_SEATS_PER_BOOKING
  const review = useRef<HTMLDialogElement>(null)
  const [validateBooking, validation] = useValidateBookingMutation()
  const [confirmBooking, confirmation] = useConfirmBookingMutation()
  const quote = confirmation.data ?? validation.data
  const error = confirmation.error ?? validation.error
  const details = error && 'data' in error ? error.data : null
  const message = details && typeof details === 'object' && 'message' in details && typeof details.message === 'string'
    ? details.message
    : 'Couldn’t verify the booking. Refresh the seat map before trying again.'

  function reviewSeats() {
    validateBooking({ eventId: show.id, seats })
    review.current?.showModal()
  }

  function closeReview() {
    if (confirmation.isSuccess || (error && 'status' in error && error.status === 409)) {
      dispatch(clearSeats())
    }
    validation.reset()
    confirmation.reset()
  }

  return <div className="layout">
    <section>
      <h2>Upcoming events</h2>
      <div className="posters">
        {events.map((event) => {
          const active = event.id === show.id
          return <button key={event.id} className="poster" aria-pressed={active}
            style={{ backgroundImage: 'url(/' + event.id + '.svg)' }}
            onClick={() => { if (!active) dispatch(chooseEvent(event.id)) }}>
            {active && <span className="tick"><Check size={16} strokeWidth={3} /></span>}
            <strong>{event.name}</strong>
            <span>{date.format(new Date(event.startsAt))} · {event.venue}</span>
          </button>
        })}
      </div>
    </section>
    <section className="panel">
      <div className="details">
        <div className="flex items-center justify-between gap-2">
          <h1>{show.name}</h1>
          <span className="price">{rupees.format(show.priceInRupees)} / seat</span>
        </div>
        <div className="meta flex flex-wrap gap-x-5 gap-y-1">
          <span><CalendarDays size={16} />{date.format(new Date(show.startsAt))} · {time.format(new Date(show.startsAt))}</span>
          <span><MapPin size={16} />{show.venue}</span>
        </div>
      </div>
      <div className="map">
        <p role="status" className="mb-4 text-center text-sm text-slate-600">
          <strong className="text-violet-700">{seats.length} of {MAX_SEATS_PER_BOOKING} seats selected</strong>
          {atLimit && ' · Deselect a seat to choose another.'}
        </p>
        <div className="stage">Stage</div>
        {rows.map((row) => <div className="row" key={row}>
          <span>{row}</span>
          {Array.from({ length: seatsPerRow }, (_, index) => {
            const id = row + (index + 1)
            const sold = show.unavailable.includes(id)
            const selected = seats.includes(id)
            return <button key={id} className={sold ? 'seat sold' : 'seat'}
              disabled={sold || (atLimit && !selected)}
              aria-label={'Seat ' + id + (sold ? ', sold' : '')} aria-pressed={selected}
              onClick={() => dispatch(toggleSeat(id))}>{index + 1}</button>
          })}
          <span>{row}</span>
        </div>)}
        <div className="legend flex justify-center gap-5">
          <span><i />Available</span><span><i className="chosen" />Selected</span><span><i className="taken" />Sold</span>
        </div>
      </div>
      <div className="summary flex items-center justify-between gap-3">
        <div aria-live="polite" className="min-w-0">
          <strong>{seats.length ? total : 'Select seats'}</strong>
          {seats.length > 0 && <button className="link ml-3" onClick={() => dispatch(clearSeats())}>Clear</button>}
          <p>{seats.length ? seats.join(', ') : 'Choose from the map above'}</p>
        </div>
        <button className="primary" disabled={!seats.length} onClick={reviewSeats}>
          Review <ArrowRight size={18} />
        </button>
      </div>
    </section>
    <dialog ref={review} aria-labelledby="review-title" onClose={closeReview}
      onCancel={(event) => { if (confirmation.isLoading) event.preventDefault() }}>
      <form method="dialog">
        <button disabled={confirmation.isLoading} aria-label="Close review" className="float-right p-1"><X size={20} /></button>
        <h2 id="review-title">{confirmation.isSuccess ? 'Booking confirmed' : 'Your selection'}</h2>
        <h3 className="font-bold">{show.name}</h3>
        {validation.isLoading && <p className="my-5" role="status">Checking seats and price…</p>}
        {error && <p className="my-5 text-red-700" role="alert">{message}</p>}
        {quote && !error && <>
          <p className="my-3">Seats {quote.seats.join(', ')}</p>
          <strong>{quote.seats.length} × {rupees.format(quote.priceInRupees)} = {rupees.format(quote.totalInRupees)}</strong>
          {confirmation.data
            ? <p role="status" className="my-5 text-sm text-slate-600">Booking ID <code className="break-all">{confirmation.data.bookingId}</code></p>
            : <>
              <p className="my-5 text-sm text-slate-600">Seats are available until someone books them. This demo saves your booking without taking payment.</p>
              <button type="button" className="primary w-full" disabled={confirmation.isLoading}
                onClick={() => confirmBooking({ eventId: quote.eventId, seats: quote.seats })}>
                {confirmation.isLoading ? 'Confirming…' : 'Confirm booking'}
              </button>
            </>}
        </>}
        <button disabled={confirmation.isLoading} className="link mt-4 w-full">Back to seats</button>
      </form>
    </dialog>
  </div>
}
